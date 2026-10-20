// 双时区跑 server 单测（testing.md 时区防线）：坑 72 的锚定手段——时区正确性
// 不得依赖进程 TZ，date.test.ts 等期望值在 TZ=Asia/Shanghai 与 TZ=UTC 下必须一致。
// 任一时区失败即非零退出。用法：pnpm --filter server test:tz（cwd=server）
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const serverRoot = dirname(dirname(fileURLToPath(import.meta.url)));

for (const tz of ['Asia/Shanghai', 'UTC']) {
  console.log(`\n===== pnpm test (TZ=${tz}) =====`);
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', 'src/**/*.test.ts'], {
    cwd: serverRoot,
    stdio: 'inherit',
    env: { ...process.env, TZ: tz },
  });
  if (r.status !== 0) {
    console.error(`test:tz FAIL — TZ=${tz} 存在失败用例`);
    process.exit(r.status ?? 1);
  }
}
console.log('\ntest:tz PASS — 双时区全绿');
