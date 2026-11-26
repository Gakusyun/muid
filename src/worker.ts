import { handleRequest } from './handler';

/** Cloudflare Workers 模块入口：fetch(request, env, ctx) */
export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		return handleRequest(request, env);
	},
} satisfies ExportedHandler<Env>;
