import { handleRequest } from './handler';

interface EsaContext {
	env?: Record<string, unknown>;
	fetch?: (...args: unknown[]) => Promise<Response>;
	waitUntil?: (promise: Promise<unknown>) => void;
}

function asRecord(value: unknown): Record<string, unknown> {
	return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/**
 * 阿里云 ESA「函数和 Pages」入口。
 * 运行时签名：export default { async fetch(request, context, env) }
 * 配置变量优先读取第三个参数 env，同时兼容部分运行时放在 context.env 的情况。
 */
export default {
	async fetch(request: Request, context?: EsaContext, env?: Record<string, unknown>): Promise<Response> {
		return handleRequest(request, { ...asRecord(context?.env), ...asRecord(env) });
	},
};
