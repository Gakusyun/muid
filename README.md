# muid

基于 `seed + 分钟时间戳` 的确定性 ID 生成服务。一份共享核心 + 一个 CF/ESA 共用的模块入口，两个平台都可以直接从 GitHub 在各自平台侧构建部署。

## 目录结构

```
src/
  muid.ts                     核心算法（参数解析、SHA-256 哈希链、base62 编码）
  handler.ts                  平台无关的 Request -> Response 处理
  module-entry.ts             CF 与 ESA 共用的模块入口（export default { fetch }）
  version.generated.ts        构建时生成（已 gitignore），导出完整 40 位 commit SHA
scripts/
  build.mjs                   构建时解析 commit 并生成 src/version.generated.ts
test/                         vitest 测试（核心算法、HTTP 行为、模块入口）
public/
  robots.txt                  静态资源目录（避免把仓库源码当静态文件发布）
esa.jsonc                     ESA 构建配置（entry 指向 src/module-entry.ts，静态目录 ./public）
wrangler.jsonc                Cloudflare 配置（main 指向 src/module-entry.ts）
```

两个平台共用同一条请求处理路径：都直接使用 `module-entry.ts`（兼容两种 env 参数位置）。真正的逻辑全部在 `src/muid.ts` 和 `src/handler.ts`。

## 平台部署

两个平台都是「在平台控制台连接 GitHub 仓库 → 平台侧自动构建部署」，不需要本地构建，也不需要安装任何厂商 CLI。

### Cloudflare Workers

1. Cloudflare 控制台 → Workers & Pages → 连接 GitHub 仓库。
2. Worker 名称与 `wrangler.jsonc` 的 `name` 保持一致（`muid`）。
3. 构建命令填 `npm run build`（解析 commit 并生成版本文件），部署命令使用默认的 `npx wrangler deploy`；Wrangler 会直接打包 `src/module-entry.ts`。Cloudflare Workers Builds 默认注入 `WORKERS_CI_COMMIT_SHA`，构建脚本直接使用。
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

3. ESA 平台负责构建 `src/module-entry.ts`（支持 TypeScript）；构建命令填 `npm run build`（生成版本文件）。ESA 没有内置 commit 变量，构建脚本会回退到 `git rev-parse HEAD`；若构建环境没有 git，只能在每次部署时手动设置 `MUID_COMMIT`。
4. 静态资源目录为 `./public`，不会把 `src/`、`package.json` 等源码文件当静态文件发布。
5. `SEED_DEFAULT`、`SEED_MAX_LEN` 在控制台「函数变量」中配置，运行时通过 `fetch(request, context, env)` 的第三个参数读取。
6. 域名/路由在 ESA 控制台绑定。

## HTTP API

```
GET  /?seed=abc&len=32&timestamp=1712345640&format=json
GET  /?version
POST /?format=json
     {"seed":"abc","len":32,"timestamp":1712345640}
```

| 参数 | 别名 | 默认值 | 说明 |
|------|------|--------|------|
| `seed` | `s` | `Gakusyun` | 仅保留 `[A-Za-z0-9_-]`，最长 64 |
| `len` | `l` | `32` | 1–256 |
| `timestamp` | `t` | 当前时间 | 秒级 Unix 时间戳，按分钟对齐 |
| `format` | `f` | `text` | `json` 返回 JSON，其余返回纯文本 |
| `version` | `v` | — | 只要出现就覆盖其他全部参数，仅返回完整 40 位 commit SHA |

- 同一分钟、同一 `seed` 生成的 ID 恒定；显式 `timestamp` 时响应带一年 immutable 缓存。
- 任意 `len1 < len2`，`id(len1)` 一定是 `id(len2)` 的前缀。
- 支持 `GET`、`HEAD`、`POST`（JSON / urlencoded），响应带 CORS 头。
- `format=json` 的成功响应包含 `version` 字段；`version` / `v` 命中时始终返回纯文本（忽略 `format`）。

## 本地开发与验证

```bash
npm install
npm run type-check   # tsc 类型检查
npm test             # vitest（Node 环境），覆盖核心算法、HTTP 行为与 CF / ESA 模块入口
npm run dev          # 本地调试 Cloudflare 入口：wrangler dev
```

## 说明

- 核心只依赖标准 Web API：`crypto.subtle.digest`、`TextEncoder/TextDecoder`、`Request/Response`，两个平台均支持。
- query 与 urlencoded 请求体由代码自行解析，不依赖 `URLSearchParams` / `FormData`。
- 运行配置全部在平台侧：CF 用 `wrangler.jsonc` vars 或控制台，ESA 用函数变量；不使用 `.env`。
- 仓库不包含真实构建产物或部署流水线，构建和部署都以各平台控制台的 Git 集成为准。
- `npm run build` 在构建时解析当前 commit（优先 `MUID_COMMIT`、`WORKERS_CI_COMMIT_SHA` 等 CI 变量，其次 `git rev-parse HEAD`）并生成已 gitignore 的 `src/version.generated.ts`；拿不到 commit 时构建直接失败，不会发布 `unknown`。
- `npm install`（postinstall）与 `npm run dev` / `npm test` / `npm run type-check`（pre-script）都会自动生成版本文件，本地开发无需手工执行构建。
- 修改 `wrangler.jsonc` 的绑定或 vars 后，需要手动运行 `npx wrangler types` 更新 `worker-configuration.d.ts`。
