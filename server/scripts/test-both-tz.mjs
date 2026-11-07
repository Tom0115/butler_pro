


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
