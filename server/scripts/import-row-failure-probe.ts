/**
 * 导入行级失败探针（2026-11-02）：守「一行坏只坏一行」这条契约。
 *
 * 背景：行校验原先挂在端点 body 的 ProductImportRowSchema 上，走 ZodValidationPipe ——
 * 一行名字空着，整批 1000 行被 400 拒掉；而编码/分类/品牌那些业务校验在服务层逐行失败。
 * 同一批数据两种粒度。现在行校验整体下沉到服务层逐行 safeParse，端点只守信封。
 *
 * 这条探针必须在真库上跑：要断言的正是"坏行在旁边时好行照样入库"。
 *   1) 3 行（好/坏名/好）→ results 3 条、successCount 2、坏行 message 含「请输入商品名称」
 *   2) 好行真的入库（code 非空），不是"全都没导"
 *   3) code 含空格 → 该行 message 含「不能包含空格」
 *   4) code 填保留段（全角 Ｐ１００１ → P1001）→ 该行 message 含「系统自动编码」
 *   5) 清理后库里零残留
 *
 * 走真实服务方法（ProductImportService.import），不复制 SQL/规则——复制就会与实现漂移。
 * 自建自删，退出前保证库里回到基线。
 *
 * 用法：pnpm --filter @butler/server probe:import
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { ProductImportService } from '../src/modules/product/item/product-import.service.js';
import { ProductInsertService } from '../src/modules/product/item/product-insert.service.js';
import { InventoryService } from '../src/modules/inventory/stock/inventory.service.js';
import { OperationLogService } from '../src/modules/system/operation-log.service.js';
import type { PrismaService } from '../src/modules/prisma/prisma.service.js';

function fail(msg: string): never {
  throw new Error(msg);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});
const p = prisma as unknown as PrismaService;
const inventory = new InventoryService(p);
const svc = new ProductImportService(p, new OperationLogService(p), new ProductInsertService(inventory));
// 探针不需要真实权限位：只用到 sub/username（写日志与 creatorId）
const OPERATOR = { sub: '1', userId: 1, username: 'probe', roleName: 'admin', permissions: [] } as never;
const PREFIX = '__probe_import_';

async function main(): Promise<void> {
  const unit = await prisma.unit.findFirst({ select: { id: true, name: true } });
  if (!unit) fail('库里没有单位，无法建导入行');

  try {
    // 1) 三条：好 / 名字空 / 好
    const rows = [
      { code: `${PREFIX}ok1`, name: '探针导入好行甲', unitName: unit.name, salePrice: '1' },
      { code: `${PREFIX}bad_name`, name: '   ', unitName: unit.name, salePrice: '1' },
      { code: `${PREFIX}ok2`, name: '探针导入好行乙', unitName: unit.name, salePrice: '1' },
    ];
    const first = await svc.import(rows, OPERATOR, '127.0.0.1', false);

    if (first.results.length !== rows.length) {
      fail(`results 条数 ${first.results.length} ≠ 提交行数 ${rows.length}（逐行反馈契约破了）`);
    }
    if (first.successCount !== 2) {
      fail(`successCount=${first.successCount}，期望 2（坏行不该拖累好行）`);
    }
    const bad = first.results[1];
    if (bad.success) fail('第 2 行（名字为空）竟然成功了');
    if (!bad.message.includes('请输入商品名称')) {
      fail(`第 2 行文案是「${bad.message}」，期望含「请输入商品名称」`);
    }
    const good = first.results[0];
    if (!good.success || !good.code) {
      fail(`第 1 行应入库且返回编码，实际 success=${good.success} code=${good.code}`);
    }
    const stored = await prisma.product.count({ where: { code: { startsWith: PREFIX } } });
    if (stored !== 2) fail(`库里应有 2 条探针商品，实际 ${stored}`);

    // 2) 编码含空格 → 行级失败
    const space = await svc.import(
      [{ code: 'A B', name: '探针空格码', unitName: unit.name, salePrice: '1' }],
      OPERATOR,
      '127.0.0.1',
      false,
    );
    if (space.results[0].success || !space.results[0].message.includes('不能包含空格')) {
      fail(`空格码文案是「${space.results[0].message}」，期望含「不能包含空格」`);
    }

    // 3) 编码撞系统保留段（全角 Ｐ１００１ 先归一成 P1001）→ 行级失败
    const reserved = await svc.import(
      [{ code: 'Ｐ１００１', name: '探针保留段', unitName: unit.name, salePrice: '1' }],
      OPERATOR,
      '127.0.0.1',
      false,
    );
    if (reserved.results[0].success || !reserved.results[0].message.includes('系统自动编码')) {
      fail(`保留段码文案是「${reserved.results[0].message}」，期望含「系统自动编码」`);
    }

    console.log(
      'probe:import PASS — 5 项断言全部成立（坏行不拖累好行、results 与提交行数一致、编码类行级失败）',
    );
  } finally {
    await prisma.product.deleteMany({ where: { code: { startsWith: PREFIX } } });
    const left = await prisma.product.count({ where: { code: { startsWith: PREFIX } } });
    await prisma.$disconnect();
    if (left > 0) fail(`清理不干净，残留 ${left} 条探针商品`);
  }
}

main().catch((e: unknown) => {
  console.error('probe:import FAIL —', e instanceof Error ? e.message : e);
  process.exit(1);
});
