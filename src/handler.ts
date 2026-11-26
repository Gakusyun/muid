import { generateId, ParamError, parseParams } from './muid';

type Entries = [string, string][];

export interface MuidEnv {
	SEED_DEFAULT?: string;
	SEED_MAX_LEN?: string;
}

/** 将各平台传入的 env（Cloudflare/ESA 的 env 对象、EdgeOne 的全局 env）收窄为字符串配置 */
export function normalizeEnv(source: unknown): MuidEnv {
	const env: MuidEnv = {};
	if (typeof source !== 'object' || source === null) return env;
	const record = source as Record<string, unknown>;
	for (const key of ['SEED_DEFAULT', 'SEED_MAX_LEN'] as const) {
		const value = record[key];
		if (typeof value === 'string') env[key] = value;
		else if (typeof value === 'number' || typeof value === 'boolean') env[key] = String(value);
	}
	return env;
}

function jsonResponse(body: unknown, status: number, headers: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			'Content-Type': 'application/json;charset=utf-8',
			'Access-Control-Allow-Origin': '*',
			...headers,
		},
	});
}

/** 容错解码：非法百分号编码时原样返回，避免边缘运行时抛出异常 */
function decodeComponent(value: string): string {
	try {
		return decodeURIComponent(value.replace(/\+/g, ' '));
	} catch {
		return value;
	}
}

/** 解析 a=1&b=2 形式的参数串，query 与 urlencoded 请求体共用 */
function parseEntries(source: string): Entries {
	const entries: Entries = [];
	for (const pair of source.split('&')) {
		if (!pair) continue;
		const eq = pair.indexOf('=');
		const key = eq < 0 ? pair : pair.slice(0, eq);
		const value = eq < 0 ? '' : pair.slice(eq + 1);
		entries.push([decodeComponent(key), decodeComponent(value)]);
	}
	return entries;
}

/** 从 request.url 手动解析 query：不依赖 URLSearchParams（ESA 运行时文档未列出该 API） */
function parseQuery(url: string): Entries {
	const start = url.indexOf('?');
	if (start < 0) return [];
	const end = url.indexOf('#', start);
	return parseEntries(url.slice(start + 1, end < 0 ? undefined : end));
}

/** 按 UTF-8 读取请求体：不用 request.text()，避免运行时按 Content-Type 猜测编码 */
function readText(request: Request): Promise<string> {
	return request.arrayBuffer().then((buffer) => new TextDecoder().decode(buffer));
}

/** 读取请求体参数：JSON 对象或 urlencoded 表单；类型不支持时返回 undefined */
async function readBodyParams(request: Request): Promise<Entries | undefined> {
	const contentType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
	if (contentType === 'application/json') {
		let data: unknown;
		try {
			data = JSON.parse(await readText(request));
		} catch {
			throw new ParamError('Invalid JSON body: must be a JSON object');
		}
		if (typeof data !== 'object' || data === null || Array.isArray(data)) {
			throw new ParamError('Invalid JSON body: must be a JSON object');
		}
		return Object.entries(data).flatMap(([key, value]) => {
			if (typeof value === 'string') return [[key, value] as [string, string]];
			if (typeof value === 'number' || typeof value === 'boolean') return [[key, String(value)] as [string, string]];
			return [];
		});
	}
	if (contentType === 'application/x-www-form-urlencoded') {
		return parseEntries(await readText(request));
	}
	return undefined;
}

async function handle(envSource: unknown, query: Entries, body?: Entries): Promise<Response> {
	try {
		const params = parseParams(query, body, normalizeEnv(envSource));

		const explicitTimestamp = params.timestamp !== undefined;
		const nowSec = Math.floor(Date.now() / 1000);
		const sourceSec = explicitTimestamp ? params.timestamp! : nowSec;
		const minuteTime = sourceSec - (sourceSec % 60);
		const remainingSec = 60 - (nowSec % 60);

		const id = await generateId(params.seed, minuteTime, params.len);
		const cacheControl = explicitTimestamp ? 'public, max-age=31536000, immutable' : `public, max-age=${remainingSec}`;
		const corsAndCache = {
			'Access-Control-Allow-Origin': '*',
			'Cache-Control': cacheControl,
		};

		if (params.format === 'json') {
			return jsonResponse({ seed: params.seed, len: params.len, minuteTimestamp: minuteTime, id }, 200, corsAndCache);
		}
		return new Response(id, {
			headers: {
				'Content-Type': 'text/plain;charset=utf-8',
				...corsAndCache,
			},
		});
	} catch (err) {
		if (err instanceof ParamError) {
			return jsonResponse({ error: err.message }, 400);
		}
		console.error('ID generation error:', err);
		return jsonResponse({ error: 'Internal Server Error' }, 500, { 'Cache-Control': 'no-cache, no-store, must-revalidate' });
	}
}

async function dispatch(request: Request, envSource: unknown): Promise<Response> {
	const method = request.method.toUpperCase();
	const query = parseQuery(request.url);
	if (method === 'GET' || method === 'HEAD') {
		const response = await handle(envSource, query);
		if (method === 'HEAD') return new Response(null, { status: response.status, headers: response.headers });
		return response;
	}
	if (method === 'POST') {
		let body: Entries | undefined;
		try {
			body = await readBodyParams(request);
		} catch (err) {
			if (err instanceof ParamError) return jsonResponse({ error: err.message }, 400);
			return jsonResponse({ error: 'Invalid request body' }, 400);
		}
		if (body === undefined) {
			return jsonResponse({ error: 'Unsupported Content-Type: use application/json or application/x-www-form-urlencoded' }, 400);
		}
		return handle(envSource, query, body);
	}
	return jsonResponse({ error: `Method ${method} not allowed` }, 405, { Allow: 'GET, HEAD, POST' });
}

/** 平台无关入口：标准 Request + env 进，标准 Response 出 */
export function handleRequest(request: Request, envSource?: unknown): Promise<Response> {
	return dispatch(request, envSource);
}
