import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ERR, STOCK_WARNING } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import {
  adjustCreateLogEntry,
  buildAdjustRecordRemark,
  classifyStockWarning,
  stockWarningConditionSql,
} from './inventory-plan.js';

const op = { id: 9n, username: '测试员' };

describe('classifyStockWarning（预警三态真相表）', () => {
  it('负库存恒为 negative，且优先级高于低库存（负数也低于下限时归 negative）', () => {
    assert.equal(classifyStockWarning('-5', '10', '100'), STOCK_WARNING.NEGATIVE);
    assert.equal(classifyStockWarning('-0.01', null, null), STOCK_WARNING.NEGATIVE);
  });

  it('低于下限（qty >= 0 且 < min）为 low；恰好等于下限不算 low', () => {
    assert.equal(classifyStockWarning('0', '5', '100'), STOCK_WARNING.LOW);
    assert.equal(classifyStockWarning('4.99', '5', '100'), STOCK_WARNING.LOW);
    assert.equal(classifyStockWarning('5', '5', '100'), null);
  });

  it('高于上限（qty > max）为 high；恰好等于上限不算 high', () => {
    assert.equal(classifyStockWarning('100.01', '5', '100'), STOCK_WARNING.HIGH);
    assert.equal(classifyStockWarning('100', '5', '100'), null);
  });

  it('未设阈值或区间内为 null（正常）', () => {
    assert.equal(classifyStockWarning('10', null, null), null);
    assert.equal(classifyStockWarning('50', '5', '100'), null);
    assert.equal(classifyStockWarning('0', null, null), null);
  });

  it('只设上限时下限判空跳过；数量两位归一', () => {
    assert.equal(classifyStockWarning('200', null, '100'), STOCK_WARNING.HIGH);
    assert.equal(classifyStockWarning('1.500', '2', '100'), STOCK_WARNING.LOW);
  });
});

describe('stockWarningConditionSql（SQL 预警片段真相表，与 TS 表同分支）', () => {
  const eff = Prisma.sql`COALESCE(i.qty, 0)`;
  const minCol = Prisma.sql`products.min_stock`;
  const maxCol = Prisma.sql`products.max_stock`;

  it('negative：仅 < 0 分支', () => {
    const sql = stockWarningConditionSql(eff, minCol, maxCol, STOCK_WARNING.NEGATIVE).sql;
    assert.equal(sql, '(COALESCE(i.qty, 0) < 0)');
  });

  it('low：qty >= 0 且阈值列非空且 eff < 阈值列', () => {
    const sql = stockWarningConditionSql(eff, minCol, maxCol, STOCK_WARNING.LOW).sql;
    assert.equal(
      sql,
      '(COALESCE(i.qty, 0) >= 0 AND products.min_stock IS NOT NULL AND COALESCE(i.qty, 0) < products.min_stock)',
    );
  });

  it('high：qty >= 0 且阈值列非空且 eff > 阈值列', () => {
    const sql = stockWarningConditionSql(eff, minCol, maxCol, STOCK_WARNING.HIGH).sql;
    assert.equal(
      sql,
      '(COALESCE(i.qty, 0) >= 0 AND products.max_stock IS NOT NULL AND COALESCE(i.qty, 0) > products.max_stock)',
    );
  });

  it('warned：负/低/高三支括号并集，逐字节对齐旧 stockList 过滤器', () => {
    const sql = stockWarningConditionSql(eff, minCol, maxCol, STOCK_WARNING.WARNED).sql;
    assert.equal(
      sql,
      '((COALESCE(i.qty, 0) < 0) OR (COALESCE(i.qty, 0) >= 0 AND products.min_stock IS NOT NULL AND COALESCE(i.qty, 0) < products.min_stock) OR (COALESCE(i.qty, 0) >= 0 AND products.max_stock IS NOT NULL AND COALESCE(i.qty, 0) > products.max_stock))',
    );
  });

  it('normal：对 warned 取反', () => {
    const sql = stockWarningConditionSql(eff, minCol, maxCol, STOCK_WARNING.NORMAL).sql;
    assert.match(sql, /^NOT \(\(COALESCE\(i\.qty, 0\) < 0\)/);
  });
});

describe('buildAdjustRecordRemark（报损报溢流水备注装配）', () => {
  it('负数量 = 报损，正数量 = 报溢，带用户备注拼「：」', () => {
    assert.equal(buildAdjustRecordRemark('-3', '破损', '外包装压坏'), '报损（破损）：外包装压坏');
    assert.equal(buildAdjustRecordRemark('3', '赠品', '活动赠入'), '报溢（赠品）：活动赠入');
  });

  it('无用户备注时不留悬挂分隔符', () => {
    assert.equal(buildAdjustRecordRemark('3', '其他', null), '报溢（其他）');
    assert.equal(buildAdjustRecordRemark('-3', '失窃', null), '报损（失窃）');
  });

  it('拼接总长恰好 200 放行（TEXT_LIMITS.remark 物理底线）', () => {
    const remark = buildAdjustRecordRemark('-3', '破损', 'x'.repeat(193));
    assert.equal(remark.length, 200);
  });

  it('拼接总长超 200 → VALIDATION_FAILED', () => {
    assert.throws(
      () => buildAdjustRecordRemark('-3', '破损', 'x'.repeat(194)),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.VALIDATION.FAILED,
    );
  });
});

describe('adjustCreateLogEntry（审计 builder 键集冻结）', () => {
  const product = { id: 42n, name: '测试商品', spec: '500ml', code: 'P1042', brandName: '测试品牌' };
  it('键序、module/action/targetDesc/detail 逐值冻结', () => {
    const e = adjustCreateLogEntry(op, product, {
      beforeQty: '10.00',
      afterQty: '7.00',
      changeQty: '-3.00',
      reason: '破损',
      userRemark: '外包装压坏',
      recordRemark: '报损（破损）：外包装压坏',
    });
    assert.deepEqual(Object.keys(e), ['userId', 'username', 'module', 'action', 'targetId', 'targetDesc', 'detail']);
    assert.equal(e.module, 'inventory');
    assert.equal(e.action, 'adjust_create');
    assert.equal(e.targetId, 42n);
    assert.equal(e.targetDesc, '商品 P1042 测试商品 500ml（测试品牌）报损（破损）：外包装压坏');
    assert.deepEqual(e.detail, {
      before: { qty: '10.00' },
      after: { qty: '7.00' },
      changeQty: '-3.00',
      reason: '破损',
      remark: '外包装压坏',
    });
    assert.deepEqual(Object.keys(e.detail as object), ['before', 'after', 'changeQty', 'reason', 'remark']);
  });

  it('用户备注为 null 时 detail.remark 归 null（非 undefined）', () => {
    const e = adjustCreateLogEntry(op, product, {
      beforeQty: '10.00',
      afterQty: '13.00',
      changeQty: '3.00',
      reason: '赠品',
      userRemark: null,
      recordRemark: '报溢（赠品）',
    });
    assert.equal(e.targetDesc, '商品 P1042 测试商品 500ml（测试品牌）报溢（赠品）');
    assert.equal((e.detail as { remark: unknown }).remark, null);
    assert.ok('remark' in (e.detail as object));
  });
});
