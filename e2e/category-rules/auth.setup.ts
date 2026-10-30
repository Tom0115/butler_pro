import { test as setup } from '@playwright/test';
import { join } from 'node:path';

// 登录态一次性建立（同 brand-rules/write-paths 护栏模式；token 7 天有效，文件已 gitignore）
const STATE_PATH = join(__dirname, 'category-rules-auth.json');

setup('登录并保存 storageState', async ({ page }) => {
  await page.goto('/login');
  // 弱口令强制改密（坑 99）：判据是「离开登录页」，不是等某个具体路径
  // dev 栈（vite 代理 + nest watch）偶发 502 空响应会让登录静默失败，故最多重试三次
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await page.getByPlaceholder('用户名').fill('admin');
    await page.getByPlaceholder('密码').fill('123456');
    const submit = page.getByRole('button', { name: '登 录' });
    await submit.waitFor({ state: 'visible' });
    await submit.click();
    const ok = await page
      .waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20_000 })
      .then(() => true)
      .catch(() => false);
    if (ok) break;
    if (attempt === 3) throw new Error('登录三次都被留在登录页（检查 dev 栈 / 代理）');
    await page.waitForTimeout(1_000);
  }
  // 页签栏持久化清干净（坑 100：storageState 是整份 localStorage 快照）
  await page.evaluate(() => localStorage.removeItem('butler-tabbar'));
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.context().storageState({ path: STATE_PATH });
});
