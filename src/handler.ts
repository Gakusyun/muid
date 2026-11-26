import { generateId, isVersionRequest, ParamError, parseParams } from './muid';
import { VERSION } from './version.generated';

type Entries = [string, string][];

export interface MuidEnv {
	SEED_DEFAULT?: string;
	SEED_MAX_LEN?: string;
}

/** 从各平台传入的 env 中只提取字符串配置 */
export function normalizeEnv(source: unknown): MuidEnv {
	const env: MuidEnv = {};
	if (typeof source !== 'object' || source === null) return env;
	const record = source as Record<string, unknown>;
	for (const key of ['SEED_DEFAULT', 'SEED_MAX_LEN'] as const) {
		const value = record[key];
		if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') env[key] = String(value);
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

/** version 命中时只返回构建时注入的完整 commit SHA，不进入任何参数校验与 ID 生成 */
function versionResponse(): Response {
	return new Response(VERSION, {
		headers: {
			'Content-Type': 'text/plain;charset=utf-8',
			'Access-Control-Allow-Origin': '*',
			'Cache-Control': 'no-store',
		},
	});
}

/** 按 UTF-8 读取请求体，避免运行时按 Content-Type 猜测编码 */
async function readText(request: Request): Promise<string> {
	return new TextDecoder().decode(await request.arrayBuffer());
}

/** 读取请求体参数：JSON 对象或 urlencoded 表单；类型不支持时返回 undefined */
async function readBodyParams(request: Request): Promise<Entries | undefined> {
	const contentType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
	if (contentType !== 'application/json' && contentType !== 'application/x-www-form-urlencoded') return undefined;

	const text = await readText(request);
	if (contentType === 'application/x-www-form-urlencoded') return [...new URLSearchParams(text)];

	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		throw new ParamError('Invalid JSON body: must be a JSON object');
	}
	if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new ParamError('Invalid JSON body: must be a JSON object');
	return Object.entries(data).flatMap(([key, value]) => {
		if (typeof value === 'string') return [[key, value] as [string, string]];
		if (typeof value === 'number' || typeof value === 'boolean') return [[key, String(value)] as [string, string]];
		return [];
	});
}

async function handle(envSource: unknown, query: Entries, body?: Entries): Promise<Response> {
	try {
		if (isVersionRequest(query, body)) return versionResponse();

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
			return jsonResponse({ seed: params.seed, len: params.len, minuteTimestamp: minuteTime, id, version: VERSION }, 200, corsAndCache);
		}
		return new Response(id, { headers: { 'Content-Type': 'text/plain;charset=utf-8', ...corsAndCache } });
	} catch (err) {
		if (err instanceof ParamError) return jsonResponse({ error: err.message }, 400);
		console.error('ID generation error:', err);
		return jsonResponse({ error: 'Internal Server Error' }, 500, { 'Cache-Control': 'no-cache, no-store, must-revalidate' });
	}
}

async function dispatch(request: Request, envSource: unknown): Promise<Response> {
	const method = request.method.toUpperCase();
	const query: Entries = [...new URL(request.url).searchParams];
	if (method === 'GET' || method === 'HEAD') {
		const response = await handle(envSource, query);
		return method === 'HEAD' ? new Response(null, { status: response.status, headers: response.headers }) : response;
	}
	if (method === 'POST') {
		// version 覆盖所有参数（含请求体），无需解析 body
		if (isVersionRequest(query)) return versionResponse();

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
