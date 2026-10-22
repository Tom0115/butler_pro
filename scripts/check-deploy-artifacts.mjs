#!/usr/bin/env node
/**
 * 部署产物结构自检（2026-10-22 审计）：`pnpm check:deploy`
 *
 * 为什么需要：CI 曾全绿但 `docker compose build` 必然失败——因为本地开发机上
 * 早已有 `prisma generate` 的产物、早已装好依赖，"从干净上下文构建"这条路径
 * 从来没人跑过。本脚本做**秒级静态检查**，把那次踩到的每个坑变成一条断言，
 * 不必每次等几分钟的镜像构建就能发现。
 *
 * 镜像实际能不能构建仍以 CI 的 docker-build job 为准（本脚本不替代它）；
 * 这里只负责"结构性错误立刻红"，让失败信息可读、定位在文件行。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const ok = [];

const read = (rel) => readFileSync(join(ROOT, rel), 'utf-8');
/** 读文件；缺失返回 null（由调用方决定是报错还是跳过），避免裸崩给出难读的 stack */
const readIfExists = (rel) => (existsSync(join(ROOT, rel)) ? read(rel) : null);

// ---- 1) compose 引用的每个 dockerfile 都必须存在 -------------------------
const compose = read('docker-compose.yml');
const dockerfiles = [...compose.matchAll(/dockerfile:\s*(\S+)/g)].map((m) => m[1]);
if (dockerfiles.length === 0) errors.push('docker-compose.yml 里没有找到任何 dockerfile 引用（解析逻辑要跟着改？）');
for (const df of new Set(dockerfiles)) {
  if (existsSync(join(ROOT, df))) ok.push(`compose 引用的 ${df} 存在`);
  else errors.push(`docker-compose.yml 引用了 ${df}，但文件不存在 —— compose build 会直接失败`);
}

// ---- 2) .dockerignore 不能排除构建必需项 --------------------------------
const ignorePath = join(ROOT, '.dockerignore');
if (!existsSync(ignorePath)) {
  errors.push('缺少 .dockerignore —— 构建上下文会包含各包 node_modules（数 GB）与本地 .env');
} else {
  ok.push('.dockerignore 存在');
  const patterns = read('.dockerignore')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

  // 这些路径是构建/运行必需的，被排除即构建失败或产物缺失
  const required = [
    ['server/src/generated', 'server 源码全线 import（prisma generate 产物）'],
    ['packages/money-core/src', '内核源码'],
    ['packages/api-contracts/src', '契约源码'],
    ['pnpm-lock.yaml', 'frozen install 依赖它'],
    ['tsconfig.base.json', '各包 tsconfig 都 extends 它'],
  ];
  for (const [path, why] of required) {
    // 简易匹配：完全相等 / `**/xxx` 形式 / 前缀目录
    const base = path.split('/').pop();
    const hit = patterns.some(
      (p) =>
        p === path ||
        p === `**/${path}` ||
        p === base ||
        p === `**/${base}` ||
        p === `**/generated` && path.endsWith('generated'),
    );
    if (hit) errors.push(`.dockerignore 排除了 ${path}（${why}）—— 会让镜像构建失败或缺产物`);
  }
}

// ---- 3) 两个 Dockerfile 都必须 COPY tsconfig.base.json ------------------
for (const df of ['server/Dockerfile', 'client/Dockerfile']) {
  const text = readIfExists(df);
  if (text === null) continue; // 缺失已由第 1 条报，这里跳过避免重复/崩栈
  if (!text.includes('tsconfig.base.json')) {
    errors.push(`${df} 没有 COPY tsconfig.base.json —— 各包 tsconfig extends 它，tsup dts 会报 TS5083`);
  } else {
    ok.push(`${df} 已 COPY tsconfig.base.json`);
  }
  if (!text.includes('--frozen-lockfile')) {
    errors.push(`${df} 未用 --frozen-lockfile —— 生产镜像可能装出与锁文件不一致的依赖`);
  }
}

// ---- 4) server 镜像必须 prisma generate --------------------------------
const serverDf = readIfExists('server/Dockerfile') ?? '';
if (!serverDf.includes('prisma generate')) {
  errors.push('server/Dockerfile 缺 prisma generate —— src/generated 不入库，nest build 会报大量 TS2307');
} else ok.push('server/Dockerfile 含 prisma generate');

// ---- 5) Prisma 配置与 seed 的运行时依赖必须进镜像 ----------------------
if (!serverDf.includes('prisma.config.ts')) {
  errors.push('server/Dockerfile 未把 prisma.config.ts 拷进镜像 —— 启动时 migrate deploy 找不到 schema');
} else ok.push('server/Dockerfile 含 prisma.config.ts');
if (!/COPY --from=build .*src\/generated/.test(serverDf)) {
  errors.push('server/Dockerfile 未把 src/generated 拷进运行镜像 —— seed.ts 会 MODULE_NOT_FOUND');
} else ok.push('server/Dockerfile 已拷 src/generated（seed 依赖）');

// ---- 6) seed.ts 不得 import 未经编译的 src 业务源码 ---------------------
const seed = readIfExists('server/prisma/seed.ts') ?? '';
const badSeedImport = [...seed.matchAll(/from '\.\.\/src\/(?!generated\/)/g)];
if (badSeedImport.length > 0) {
  errors.push(
    `server/prisma/seed.ts 引用了 ../src/ 下的业务源码（不是 generated）—— 运行时镜像只有 dist/，seed 会 MODULE_NOT_FOUND`,
  );
} else ok.push('seed.ts 只依赖 src/generated 或 npm 包');

// ---- 7) 两个镜像都必须非 root 运行 ------------------------------------
if (!/^USER\s+(?!root)/m.test(serverDf)) errors.push('server/Dockerfile 未声明非 root USER');
else ok.push('server/Dockerfile 非 root 运行');
const clientDf = readIfExists('client/Dockerfile') ?? '';
if (!/^USER\s+(?!root)/m.test(clientDf)) errors.push('client/Dockerfile 未声明非 root USER');
else ok.push('client/Dockerfile 非 root 运行');

// ---- 8) nginx 监听端口与 compose 端口映射必须一致 ----------------------
const nginxConf = readIfExists('deploy/nginx.conf') ?? '';
const listen = nginxConf.match(/listen\s+(\d+)\s*;/)?.[1];
if (!listen) errors.push('deploy/nginx.conf 未找到 listen 端口');
else {
  // nginx 服务映射形如 "${HTTP_PORT:-80}:8080"
  const nginxBlock = compose.slice(compose.indexOf('  nginx:'));
  const mapping = nginxBlock.match(/-\s*"\$\{HTTP_PORT:-80\}:(\d+)"/)?.[1];
  if (!mapping) errors.push('docker-compose.yml 的 nginx 端口映射格式变了，本检查需同步');
  else if (mapping !== listen) {
    errors.push(`nginx 监听 ${listen} 但 compose 映射到容器 ${mapping} —— 对外访问会 502`);
  } else ok.push(`nginx listen ${listen} ≡ compose 映射 ${mapping}`);
}

// ---- 9) 迁移目录里的角色创建与启动脚本顺序（鸡生蛋）--------------------
const migrationsDir = join(ROOT, 'server/prisma/migrations');
const createsRoles = readdirSync(migrationsDir).some((d) => {
  const p = join(migrationsDir, d, 'migration.sql');
  return existsSync(p) && readFileSync(p, 'utf-8').includes('CREATE ROLE butler_');
});
if (createsRoles) {
  const cmd = serverDf.slice(serverDf.indexOf('CMD'));
  const usesSuperuserFirst = cmd.includes('POSTGRES_PASSWORD') && cmd.indexOf('POSTGRES_PASSWORD') < cmd.indexOf('MIGRATE_DATABASE_URL');
  if (!usesSuperuserFirst) {
    errors.push(
      'butler_app/butler_migrate 角色由迁移创建，但启动脚本未先用超级用户跑 migrate —— 全新库会 P1000 起不来',
    );
  } else ok.push('启动脚本先用超级用户建角色，再用 butler_migrate 校验（避免鸡生蛋）');
}

// ---- 输出 -------------------------------------------------------------
for (const m of ok) console.log(`  ok   ${m}`);
if (errors.length > 0) {
  console.error(`\n[check:deploy] ${errors.length} 处部署产物问题：`);
  for (const e of errors) console.error(`  ✗ ${e}`);
  process.exit(1);
}
console.log(`\n[check:deploy] PASS — ${ok.length} 项结构检查全部通过`);
