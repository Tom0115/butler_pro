import { test as setup } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ensureVisualFixtures } from './visual-fixtures';

// 视觉基线固件：在 auth setup 之后、visual 基线之前跑一次，确保数据集存在（幂等）。
// 落盘 id 供 spec 拼详情页路由（如 /inventory/stocktake/:id）——id 本身不会出现在像素里，
// 故基线与 id 无关；落盘文件含不稳定内容已 gitignore。
const IDS_PATH = join(__dirname, 'visual-fixtures.json');

setup('确保视觉基线固件数据存在', async ({ page }) => {
  const ids = await ensureVisualFixtures(page);
  writeFileSync(IDS_PATH, JSON.stringify(ids, null, 2), 'utf8');
  console.log(`视觉固件就绪：${JSON.stringify(ids)}`);
});
