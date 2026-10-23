import { test as setup } from '@playwright/test';
import { join } from 'node:path';

// 登录态一次性建立（同 visual/sale-search 护栏模式：storageState 落盘给 return-flow
// 项目复用，整轮仅 1 次登录收敛抖动面；token 7 天有效，文件含凭据已 gitignore）
const STATE_PATH = join(__dirname, 'return-flow-auth.json');

setup('登录并保存 storageState', async ({ page }) => {
  await page.goto('/login');
  await page.getByPlaceholder('用户名').fill('admin');
  await page.getByPlaceholder('密码').fill('123456');
  await page.getByRole('button', { name: '登 录' }).click();
  // 弱口令强制改密（坑 99）：见 visual/auth.setup.ts 同款说明
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  // 页签栏持久化清干净（坑 100）：/change-password 那趟会留「修改密码」签
  await page.evaluate(() => localStorage.removeItem('butler-tabbar'));
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.context().storageState({ path: STATE_PATH });
});
