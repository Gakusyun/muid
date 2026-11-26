import { handleRequest, normalizeEnv, type MuidEnv } from './handler';

/** 兼容 CF 的 (request, env, ctx) 与 ESA 的 (request, context, env) */
function collectEnv(args: unknown[]): MuidEnv {
	const env: MuidEnv = {};
	for (const arg of args) {
		Object.assign(env, normalizeEnv(arg));
		Object.assign(env, normalizeEnv((arg as { env?: unknown } | null)?.env));
	}
	return env;
}

/**
 * Cloudflare Workers 与 ESA 函数和 Pages 共用的模块入口。
 * 两者都是 export default { fetch }，只是 env 所在的参数位置不同。
 */
export default {
	async fetch(request: Request, ...args: unknown[]): Promise<Response> {
		return handleRequest(request, collectEnv(args));
	},
} satisfies ExportedHandler<Env>;
