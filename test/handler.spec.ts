import { describe, expect, it } from 'vitest';
import onRequest from '../edge-functions/[[default]]';
import { handleRequest } from '../src/handler';
import moduleEntry from '../src/module-entry';

interface IdJson {
	seed: string;
	len: number;
	minuteTimestamp: number;
	id: string;
}

interface ErrorJson {
	error: string;
}

function json<T>(res: Response): Promise<T> {
	return res.json() as Promise<T>;
}

function request(pathAndQuery: string, init?: RequestInit): Request {
	return new Request(`https://muid.example.com${pathAndQuery}`, init);
}

describe('handleRequest（平台无关入口）', () => {
	it('直接传入 EdgeOne 风格的全局 env 配置', async () => {
		const res = await handleRequest(request('/?format=json&seed=abcdefghijkl&len=4'), { SEED_MAX_LEN: '8' });
		const data = await json<IdJson>(res);
		expect(data.seed).toBe('abcdefgh');
		expect(data.id).toHaveLength(4);
	});

	it('数字类型的 env 也能识别', async () => {
		const res = await handleRequest(request('/?format=json&seed=abcdefghijkl&len=4'), { SEED_MAX_LEN: 6 });
		const data = await json<IdJson>(res);
		expect(data.seed).toBe('abcdef');
	});

	it('query 百分号编码与 + 号解码', async () => {
		const res = await handleRequest(request('/?format=json&s=a%2Bb&l=4'));
		const data = await json<IdJson>(res);
		expect(data.seed).toBe('ab');
		expect(data.len).toBe(4);
	});

	it('非法百分号编码不抛错', async () => {
		const res = await handleRequest(request('/?format=json&s=%E0%A4%A&l=4'));
		expect(res.status).toBe(200);
		const data = await json<IdJson>(res);
		expect(data.seed).toBeTruthy();
	});

	it('urlencoded 请求体不依赖 FormData', async () => {
		const res = await handleRequest(
			request('/', {
				method: 'POST',
				headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
				body: 'format=json&seed=form&len=6',
			}),
		);
		const data = await json<IdJson>(res);
		expect(data.seed).toBe('form');
		expect(data.len).toBe(6);
	});

	it('JSON 请求体中的数字会被转成字符串', async () => {
		const res = await handleRequest(
			request('/', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ format: 'json', seed: 'num', len: 5 }),
			}),
		);
		const data = await json<IdJson>(res);
		expect(data.len).toBe(5);
	});

	it('空 JSON 请求体返回 400', async () => {
		const res = await handleRequest(
			request('/', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: '',
			}),
		);
		expect(res.status).toBe(400);
		expect((await json<ErrorJson>(res)).error).toMatch(/JSON/);
	});

	it('HEAD 返回与 GET 相同的状态和响应头，但 body 为空', async () => {
		const res = await handleRequest(request('/?len=8', { method: 'HEAD' }));
		expect(res.status).toBe(200);
		expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
		expect(await res.text()).toBe('');
	});
});

describe('模块入口（CF / ESA 共用）', () => {
	it('CF 风格：第二个参数 env 生效', async () => {
		const res = await moduleEntry.fetch(request('/?format=json&seed=abcdefghijkl&len=4'), { SEED_MAX_LEN: '6' });
		const data = await json<IdJson>(res);
		expect(data.seed).toBe('abcdef');
	});

	it('ESA 风格：第三个参数 env 生效', async () => {
		const res = await moduleEntry.fetch(request('/?format=json&seed=abcdefghijkl&len=4'), {}, { SEED_MAX_LEN: '5' });
		const data = await json<IdJson>(res);
		expect(data.seed).toBe('abcde');
	});

	it('兼容 context.env 中的配置', async () => {
		const res = await moduleEntry.fetch(request('/?format=json&seed=abcdefghijkl&len=4'), { env: { SEED_MAX_LEN: '3' } });
		const data = await json<IdJson>(res);
		expect(data.seed).toBe('abc');
	});
});

describe('EdgeOne Makers 入口', () => {
	it('从 context.request 取请求，从 context.env 取配置', async () => {
		const res = await onRequest({
			request: request('/?format=json&seed=abcdefghijkl&len=4'),
			env: { SEED_MAX_LEN: '4' },
		});
		const data = await json<IdJson>(res);
		expect(data.seed).toBe('abcd');
		expect(data.id).toHaveLength(4);
	});

	it('catch-all 入口不关心路径', async () => {
		const res = await onRequest({ request: request('/any/path?len=6') });
		expect(res.status).toBe(200);
		expect(await res.text()).toMatch(/^[A-Za-z0-9]{6}$/);
	});
});
