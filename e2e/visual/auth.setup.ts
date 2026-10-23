import { test as setup } from '@playwright/test';
import { join } from 'node:path';

// 登录态一次性建立：整轮视觉回归只登录一次，storageState 落盘给 visual 项目复用。
// 动机：真实 dev 环境下每用例独立登录（10+ 重试共 20 次）曾是主要挂起源——API 服务
// 偶发崩溃/重启窗口恰逢登录即整用例超时爬行；收敛为 1 次后抖动面最小且更快。
// token 有效期 7 天，落盘文件含凭据，已进 .gitignore 禁提交。
const STATE_PATH = join(__dirname, 'visual-auth.json');

setup('登录并保存 storageState', async ({ page }) => {
  await page.goto('/login');
  await page.getByPlaceholder('用户名').fill('admin');
  await page.getByPlaceholder('密码').fill('123456');
  await page.getByRole('button', { name: '登 录' }).click();
  // 弱口令强制改密（坑 99）：admin/123456 命中 WEAK_PASSWORDS，服务端登录成功即标记
  // mustChangePassword，前端 Login.vue 随即 replace 到 /change-password——不能硬等 '/'。
  // 本 setup 只要登录态（token 在 localStorage），落页后显式回首页即可。
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  // 页签栏持久化必须清干净（坑 100）：上面那趟 /change-password 会把「修改密码」签写进
  // localStorage 的 butler-tabbar，随 storageState 带到每个用例——标签栏多一签、所有
  // 基线多一处红。基线拍的是无残留态，setup 就得产出无残留态。
  await page.evaluate(() => localStorage.removeItem('butler-tabbar'));
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.context().storageState({ path: STATE_PATH });
});
