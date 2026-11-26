import { handleRequest } from '../src/handler';

interface MakersContext {
	request: Request;
	env?: Record<string, unknown>;
	params?: Record<string, string>;
	waitUntil?(promise: Promise<unknown>): void;
}

/**
 * 腾讯云 EdgeOne Pages / Makers 边缘函数入口（catch-all，匹配所有路径）。
 * 平台构建时会把本文件与 ../src 下的共享代码打包成单个 JS。
 * 配置变量在 Makers 控制台设置，运行时通过 context.env 读取。
 */
export default function onRequest(context: MakersContext): Promise<Response> {
	return handleRequest(context.request, context.env);
}
