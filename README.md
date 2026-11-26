# muid

基于 `seed + 分钟时间戳` 的确定性 ID 生成服务。一份共享核心、一个 CF/ESA 共用模块入口、一个 EO 适配入口，三个平台都可以直接从 GitHub 在各自平台侧构建部署。

## 目录结构

```
src/
  muid.ts                     核心算法（参数解析、SHA-256 哈希链、base62 编码）
  handler.ts                  平台无关的 Request -> Response 处理
  module-entry.ts             CF 与 ESA 共用的模块入口（export default { fetch }）
edge-functions/
  [[default]].ts              EO Makers 适配入口（onRequest(context) -> module-entry.fetch）
public/
  robots.txt                  静态资源目录（避免把仓库源码当静态文件发布）
esa.jsonc                     ESA 构建配置（entry 指向 src/module-entry.ts，静态目录 ./public）
edgeone.json                  EdgeOne 构建配置（静态目录 public）
wrangler.jsonc                Cloudflare 配置（main 指向 src/module-entry.ts）
```

三个平台共用同一条请求处理路径：CF 和 ESA 直接使用 `module-entry.ts`（兼容两种 env 参数位置），EdgeOne 只多一层 `onRequest(context)` 适配，内部调用同一个入口。真正的逻辑全部在 `src/muid.ts` 和 `src/handler.ts`。

## 平台部署

三个平台都是「在平台控制台连接 GitHub 仓库 → 平台侧自动构建部署」，不需要本地构建，也不需要安装任何厂商 CLI。

### Cloudflare Workers

1. Cloudflare 控制台 → Workers & Pages → 连接 GitHub 仓库。
2. Worker 名称与 `wrangler.jsonc` 的 `name` 保持一致（`muid`）。
3. 构建命令填 `npm run build`（空构建，见文末说明），部署命令使用默认的 `npx wrangler deploy`；Wrangler 会直接打包 `src/module-entry.ts`。
4. 运行时变量在 `wrangler.jsonc` 的 `vars` 中配置，或在控制台 Variables and Secrets 中配置。

### 阿里云 ESA 函数和 Pages

1. ESA 控制台 → 边缘计算和 AI → 函数和 Pages → 导入 GitHub 仓库。
2. 仓库根目录的 `esa.jsonc` 已指定入口：

   ```jsonc
   {
     "name": "muid",
     "entry": "./src/module-entry.ts"
   }
   ```

3. ESA 平台负责构建 `src/module-entry.ts`（支持 TypeScript）；构建命令填 `npm run build`（空构建）。
4. 静态资源目录为 `./public`，不会把 `src/`、`package.json` 等源码文件当静态文件发布。
5. `SEED_DEFAULT`、`SEED_MAX_LEN` 在控制台「函数变量」中配置，运行时通过 `fetch(request, context, env)` 的第三个参数读取。
6. 域名/路由在 ESA 控制台绑定。

### 腾讯云 EdgeOne Pages / Makers

1. EdgeOne Makers → 导入 GitHub 仓库。
2. `edge-functions/[[default]].ts` 会被识别为 catch-all 边缘函数，平台构建时把入口和 `src/` 下的共享代码打包成单个 JS。
3. 入口使用 `export default function onRequest(context)`，内部调用 `module-entry.fetch`；构建命令填 `npm run build`（空构建）。
4. 静态资源目录由 `edgeone.json` 指定为 `public`，避免把仓库源码当静态文件发布。
5. `SEED_DEFAULT`、`SEED_MAX_LEN` 在 Makers 控制台的函数环境变量中配置，运行时通过 `context.env` 读取。
6. 域名/路由在 EdgeOne 控制台配置。

## HTTP API

```
GET  /?seed=abc&len=32&timestamp=1712345640&format=json
POST /?format=json
     {"seed":"abc","len":32,"timestamp":1712345640}
```

| 参数 | 别名 | 默认值 | 说明 |
|------|------|--------|------|
| `seed` | `s` | `Gakusyun` | 仅保留 `[A-Za-z0-9_-]`，最长 64 |
| `len` | `l` | `32` | 1–256 |
| `timestamp` | `t` | 当前时间 | 秒级 Unix 时间戳，按分钟对齐 |
| `format` | `f` | `text` | `json` 返回 JSON，其余返回纯文本 |

- 同一分钟、同一 `seed` 生成的 ID 恒定；显式 `timestamp` 时响应带一年 immutable 缓存。
- 任意 `len1 < len2`，`id(len1)` 一定是 `id(len2)` 的前缀。
- 支持 `GET`、`HEAD`、`POST`（JSON / urlencoded），响应带 CORS 头。

## 本地开发与验证

```bash
npm install
npm run type-check   # tsc 类型检查
npm test             # vitest（Node 环境），覆盖共享入口和 ESA / EdgeOne 适配
npm run dev          # 本地调试 Cloudflare 入口：wrangler dev
```

## 说明

- 核心只依赖标准 Web API：`crypto.subtle.digest`、`TextEncoder/TextDecoder`、`Request/Response`，三个平台均支持。
- query 与 urlencoded 请求体由代码自行解析，不依赖 `URLSearchParams` / `FormData`。
- 运行配置全部在平台侧：CF 用 `wrangler.jsonc` vars 或控制台，ESA 用函数变量，EdgeOne 用环境变量；不使用 `.env`。
- 仓库不包含本地构建脚本、部署脚本或 GitHub Actions，构建和部署都以各平台控制台的 Git 集成为准。
- `npm run build` 是空操作，只用于满足 ESA / EdgeOne 控制台默认的构建命令；真正的入口编译由各平台完成。
- 修改 `wrangler.jsonc` 的绑定或 vars 后，需要手动运行 `npx wrangler types` 更新 `worker-configuration.d.ts`。
