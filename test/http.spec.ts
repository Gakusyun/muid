import { describe, expect, it } from 'vitest';
import moduleEntry from '../src/module-entry';
import { VERSION } from '../src/version.generated';

const BASE = 'https://muid.example.com';

/** format=json 成功响应体 */
interface IdJson {
	seed: string;
	len: number;
	minuteTimestamp: number;
	id: string;
	version: string;
}

/** 错误响应体 */
interface ErrorJson {
	error: string;
}

/** Node / Workers 的 Response.json() 返回 unknown，统一在此收窄为具体类型 */
function json<T>(res: Response): Promise<T> {
	return res.json() as Promise<T>;
}

function fetchMuid(pathAndQuery: string, init?: RequestInit): Promise<Response> {
	return moduleEntry.fetch(new Request(`${BASE}${pathAndQuery}`, init), {});
}

describe('HTTP: GET', () => {
	it('默认返回 32 位纯文本 ID，带 CORS 和分钟级缓存', async () => {
		const res = await fetchMuid('/');
		expect(res.status).toBe(200);
		expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
		expect(res.headers.get('Cache-Control')).toMatch(/^public, max-age=\d{1,2}$/);
		const id = await res.text();
		expect(id).toMatch(/^[A-Za-z0-9]{32}$/);
		expect(id).not.toMatch(/[-_+/=]/);
	});

	it('format=json 返回 {seed, len, minuteTimestamp, id, version}', async () => {
		const res = await fetchMuid('/?format=json&seed=abc&len=8');
		expect(res.status).toBe(200);
		expect(res.headers.get('Content-Type')).toMatch(/application\/json/);
		const data = await json<IdJson>(res);
		expect(Object.keys(data).sort()).toEqual(['id', 'len', 'minuteTimestamp', 'seed', 'version']);
		expect(data.seed).toBe('abc');
		expect(data.len).toBe(8);
		expect(data.id).toHaveLength(8);
		expect(data.minuteTimestamp % 60).toBe(0);
		expect(data.version).toBe(VERSION);
	});

	it('显式 timestamp 可复现同分钟 ID，且 immutable 缓存', async () => {
		const res1 = await fetchMuid('/?seed=abc&timestamp=1712345640&format=json');
		const res2 = await fetchMuid('/?seed=abc&timestamp=1712345640&format=json');
		const [a, b] = await Promise.all([json<IdJson>(res1), json<IdJson>(res2)]);
		expect(a.id).toBe(b.id);
		expect(a.minuteTimestamp).toBe(1712345640);
		expect(res1.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
	});

	it('不同 timestamp（跨分钟）得到不同 ID', async () => {
		const res1 = await fetchMuid('/?seed=abc&timestamp=1712345640&format=json');
		const res2 = await fetchMuid('/?seed=abc&timestamp=1712345700&format=json');
		const [a, b] = await Promise.all([json<IdJson>(res1), json<IdJson>(res2)]);
		expect(a.id).not.toBe(b.id);
	});

	it('短长度是长长度的前缀', async () => {
		const res1 = await fetchMuid('/?seed=abc&timestamp=1712345640&len=4');
		const res2 = await fetchMuid('/?seed=abc&timestamp=1712345640&len=16');
		const [short, long] = await Promise.all([res1.text(), res2.text()]);
		expect(long.startsWith(short)).toBe(true);
	});

	it('别名生效且全名优先', async () => {
		const res = await fetchMuid('/?s=abc&seed=full&l=8&format=json');
		const data = await json<IdJson>(res);
		expect(data.seed).toBe('full');
		expect(data.len).toBe(8);
	});

	it('参数非法返回 400 + JSON 错误', async () => {
		for (const query of ['?len=abc', '?len=257', '?len=0', '?t=1712345678901', '?timestamp=-5']) {
			const res = await fetchMuid(query);
			expect(res.status, query).toBe(400);
			expect(res.headers.get('Content-Type')).toMatch(/application\/json/);
			expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
			const data = await json<ErrorJson>(res);
			expect(data.error).toBeTruthy();
		}
	});

	it('不支持的方法返回 405 + Allow 头', async () => {
		const res = await fetchMuid('/', { method: 'PUT' });
		expect(res.status).toBe(405);
		expect(res.headers.get('Allow')).toBe('GET, HEAD, POST');
		const data = await json<ErrorJson>(res);
		expect(data.error).toBeTruthy();
	});

	it('HEAD 返回空 body + GET 的响应头', async () => {
		const res = await fetchMuid('/?len=8', { method: 'HEAD' });
		expect(res.status).toBe(200);
		expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
		expect(await res.text()).toBe('');
	});
});

describe('HTTP: POST', () => {
	it('JSON 请求体生效', async () => {
		const res = await fetchMuid('/?format=json', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ seed: 'post', len: 12, timestamp: 1712345640 }),
		});
		expect(res.status).toBe(200);
		const data = await json<IdJson>(res);
		expect(data.seed).toBe('post');
		expect(data.len).toBe(12);
		expect(data.id).toHaveLength(12);
		expect(data.minuteTimestamp).toBe(1712345640);
	});

	it('urlencoded 表单生效', async () => {
		const res = await fetchMuid('/?format=json', {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: 'seed=form&len=10&timestamp=1712345640',
		});
		expect(res.status).toBe(200);
		const data = await json<IdJson>(res);
		expect(data.seed).toBe('form');
		expect(data.len).toBe(10);
	});

	it('body 覆盖同名 query 参数', async () => {
		const res = await fetchMuid('/?seed=query&format=json', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ seed: 'body' }),
		});
		const data = await json<IdJson>(res);
		expect(data.seed).toBe('body');
	});

	it('不支持的 Content-Type 返回 400', async () => {
		const res = await fetchMuid('/', {
			method: 'POST',
			headers: { 'Content-Type': 'text/plain' },
			body: 'hello',
		});
		expect(res.status).toBe(400);
		const data = await json<ErrorJson>(res);
		expect(data.error).toMatch(/Content-Type/);
	});

	it('非法 JSON 请求体返回 400', async () => {
		const res = await fetchMuid('/', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: '{not json',
		});
		expect(res.status).toBe(400);
	});

	it('POST 参数非法返回 400', async () => {
		const res = await fetchMuid('/', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ len: '999' }),
		});
		expect(res.status).toBe(400);
	});

	it('POST 与 GET 对相同参数生成相同 ID', async () => {
		const getRes = await fetchMuid('/?seed=same&timestamp=1712345640&len=20');
		const postRes = await fetchMuid('/', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ seed: 'same', timestamp: 1712345640, len: 20 }),
		});
		expect(await postRes.text()).toBe(await getRes.text());
	});
});

describe('HTTP: version', () => {
	it('?version / ?v 只返回完整 40 位 commit，忽略其他全部参数', async () => {
		const res = await fetchMuid('/?version&len=abc&timestamp=bad&seed=x&format=json');
		expect(res.status).toBe(200);
		expect(res.headers.get('Content-Type')).toMatch(/text\/plain/);
		expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
		const text = await res.text();
		expect(text).toBe(VERSION);
		expect(text).toMatch(/^[0-9a-f]{40}$/);

		const alias = await fetchMuid('/?v');
		expect(await alias.text()).toBe(VERSION);
	});

	it('POST 请求体中的 version 也生效（只看是否存在，不看取值）', async () => {
		const res = await fetchMuid('/', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ version: false, len: 'bad' }),
		});
		expect(res.status).toBe(200);
		expect(await res.text()).toBe(VERSION);
	});

	it('POST ?version 优先于不支持的 Content-Type', async () => {
		const res = await fetchMuid('/?version', {
			method: 'POST',
			headers: { 'Content-Type': 'text/plain' },
			body: 'hello',
		});
		expect(res.status).toBe(200);
		expect(await res.text()).toBe(VERSION);
	});

	it('HEAD ?version 返回空 body + 版本响应头', async () => {
		const res = await fetchMuid('/?version', { method: 'HEAD' });
		expect(res.status).toBe(200);
		expect(res.headers.get('Content-Type')).toMatch(/text\/plain/);
		expect(await res.text()).toBe('');
	});
});
