import moduleEntry from '../src/module-entry';

interface MakersContext {
	request: Request;
	env?: Record<string, unknown>;
}

/**
 * 腾讯云 EdgeOne Pages / Makers 边缘函数入口（catch-all，匹配所有路径）。
 * 平台构建时会把本文件与 ../src 下的共享代码打包成单个 JS。
 * 这里只做 context -> fetch 的适配，实际处理复用 moduleEntry。
 */
export default function onRequest(context: MakersContext): Promise<Response> {
	return moduleEntry.fetch(context.request, context.env);
}
