import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import {
  masterDataNameQuery,
  disabledMessage,
  findMasterDataByName,
  type MasterDataDb,
  type MasterDataRow,
} from './master-data-shared.js';
import { normalizeForDup } from '../../../common/utils/name-dup.js';

function parts(sql: Prisma.Sql): { text: string; values: unknown[] } {
  return {
    text: (sql.strings as readonly string[]).join('?'),
    values: [...(sql.values as ReadonlyArray<unknown>)],
  };
}

function stubDb(opts: { raw?: MasterDataRow[] }): MasterDataDb {
  return {
    $queryRaw: async () => opts.raw ?? [],
  } as unknown as MasterDataDb;
}

describe('masterDataNameQuery', () => {
  it('名称只进参数位，SQL 文本无注入面', () => {
    const evil = "x'; DROP TABLE brands;--";
    const { text, values } = parts(masterDataNameQuery(evil));
    assert.ok(!text.includes('DROP TABLE'), '名称不得进入 SQL 文本');
    assert.ok(values.includes(normalizeForDup(evil)), '名称归一后以参数传递');
  });

  it('name_norm 精确等值形态（走 name_norm 唯一索引）', () => {
    const { text, values } = parts(masterDataNameQuery('Chint'));
    assert.ok(text.includes('name_norm ='), '必须按归一列等值比较');
    assert.ok(!text.includes('ILIKE'), '不得退化成 ILIKE');
    assert.ok(!text.includes('lower(name)'), '不再用 lower(name) 比');
    assert.ok(text.includes('FROM brands'), '固定查品牌表');
    assert.ok(text.includes('LIMIT 1'), '显式 LIMIT 1');
    assert.ok(values.includes('chint'), '归一值作参数');
  });

  it('状态列显式 cast 成 text（raw 查询不经过 Prisma 枚举类型映射）', () => {
    const { text } = parts(masterDataNameQuery('甲'));
    assert.ok(text.includes('status::text AS status'), 'raw 行 status 需 ::text，否则拿到枚举对象');
  });
});

describe('findMasterDataByName', () => {
  it('命中返回该行', async () => {
    const db = stubDb({ raw: [{ id: 7n, name: 'Chint', status: 'enabled' }] });
    const row = await findMasterDataByName(db, 'chint');
    assert.equal(row?.id, 7n);
  });

  it('未命中返回 null（归一后单列等值，不再有内存兜底）', async () => {
    const db = stubDb({ raw: [] });
    assert.equal(await findMasterDataByName(db, '查无此牌'), null);
  });
});

describe('disabledMessage', () => {
  it('引用路径短句：标签与名称两处插值，改口只需改这一处', () => {
    assert.equal(disabledMessage('品牌', 'Chint'), '品牌「Chint」已停用，请先在品牌管理中启用后再使用');
    assert.equal(disabledMessage('单位', '个'), '单位「个」已停用，请先在单位管理中启用后再使用');
  });
});
