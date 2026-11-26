import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** 只接受完整的 40 位 SHA，统一小写 */
const SHA_RE = /^[0-9a-f]{40}$/i;

/** 构建环境可能提供的 commit 变量，按优先级排列 */
const ENV_KEYS = [
	'MUID_COMMIT', // 手动覆盖（ESA 构建环境没有 git 时可用）
	'WORKERS_CI_COMMIT_SHA', // Cloudflare Workers Builds 默认注入
	'CF_PAGES_COMMIT_SHA', // Cloudflare Pages 兼容
	'GITHUB_SHA',
	'CI_COMMIT_SHA',
	'COMMIT_SHA',
];

function normalize(value) {
	const trimmed = value?.trim();
	return trimmed && SHA_RE.test(trimmed) ? trimmed.toLowerCase() : undefined;
}

function commitFromEnv() {
	for (const key of ENV_KEYS) {
		const commit = normalize(process.env[key]);
		if (commit) return { commit, source: key };
	}
	return undefined;
}

function commitFromGit() {
	try {
		const output = execFileSync('git', ['rev-parse', 'HEAD'], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore'],
		});
		const commit = normalize(output);
		return commit ? { commit, source: 'git rev-parse HEAD' } : undefined;
	} catch {
		return undefined;
	}
}

const resolved = commitFromEnv() ?? commitFromGit();

if (!resolved) {
	console.error('[muid] Cannot resolve the current commit SHA (40 hex chars).');
	console.error('[muid] Set MUID_COMMIT=<full sha>, or make sure git is available in the build environment.');
	process.exit(1);
}

const { commit, source } = resolved;
const target = fileURLToPath(new URL('../src/version.generated.ts', import.meta.url));
const content = [
	'// 由 scripts/build.mjs 在构建时自动生成（已被 .gitignore 忽略），请勿手工修改。',
	`export const VERSION = '${commit}';`,
	'',
].join('\n');
writeFileSync(target, content);
console.log(`[muid] version ${commit} (from ${source})`);
