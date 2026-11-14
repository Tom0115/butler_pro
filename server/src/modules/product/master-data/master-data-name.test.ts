import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import {
  masterDataNameQuery,
  archiveKeywordWhere,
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

function stubDb(opts: {
  raw?: MasterDataRow[];
  rows?: MasterDataRow[];
  seen?: { notSelf?: unknown; model?: 'brand' | 'unit' };
}): MasterDataDb {
  const rows = opts.rows ?? [];
  const findMany = async (args: { where?: unknown }) => {
    if (opts.seen) opts.seen.notSelf = args.where;
    return rows;
  };
  return {
    $queryRaw: async () => opts.raw ?? [],
    brand: { findMany },
    unit: { findMany },
  } as unknown as MasterDataDb;
}

describe('masterDataNameQuery', () => {
  it('名称只进参数位，SQL 文本无注入面', () => {
    const evil = "x'; DROP TABLE brands;--";
    const { text, values } = parts(masterDataNameQuery('brand', evil));
    assert.ok(!text.includes('DROP TABLE'), '名称不得进入 SQL 文本');
    assert.ok(values.includes(normalizeForDup(evil)), '名称归一后以参数传递');
  });

  it('name_norm 精确等值形态（走 name_norm 唯一索引）', () => {
    const { text, values } = parts(masterDataNameQuery('brand', 'Chint'));
    assert.ok(text.includes('name_norm ='), '必须按归一列等值比较');
    assert.ok(!text.includes('ILIKE'), '不得退化成 ILIKE');
    assert.ok(!text.includes('lower(name)'), '不再用 lower(name) 比');
    assert.ok(text.includes('FROM brands'), '表名按 model 拼接');
    assert.ok(text.includes('LIMIT 1'), '显式 LIMIT 1');
    assert.ok(values.includes('chint'), '归一值作参数');
  });

  it('unit 模型拼 units 表（标识符按封闭联合取值，无外部输入）', () => {
    const { text } = parts(masterDataNameQuery('unit', '个'));
    assert.ok(text.includes('FROM units'));
  });

  it('excludeId 缺省时不产生 id <> 片段，传入时以参数形态出现', () => {
    const without = parts(masterDataNameQuery('brand', '甲'));
    assert.ok(!without.text.includes('id <>'), '缺省不拼排除条件');

    const withId = parts(masterDataNameQuery('brand', '甲', 42n));
    assert.ok(withId.text.includes('id <>'), '传 excludeId 才拼排除条件');
    assert.ok(withId.values.includes(42n), 'excludeId 以参数传递');
  });

  it('状态列显式 cast 成 text（raw 查询不经过 Prisma 枚举类型映射）', () => {
    const { text } = parts(masterDataNameQuery('brand', '甲'));
    assert.ok(text.includes('status::text AS status'), 'raw 行 status 需 ::text，否则拿到枚举对象');
  });
});

describe('findMasterDataByName', () => {
  it('命中返回该行', async () => {
    const db = stubDb({ raw: [{ id: 7n, name: 'Chint', status: 'enabled' }] });
    const row = await findMasterDataByName(db, 'brand', 'chint');
    assert.equal(row?.id, 7n);
  });

  it('未命中返回 null（归一后单列等值，不再有内存兜底）', async () => {
    const db = stubDb({ raw: [] });
    assert.equal(await findMasterDataByName(db, 'brand', '查无此牌'), null);
  });

  it('excludeId 以参数透传（编辑自身不算重名）', async () => {
    const db = stubDb({ raw: [] });
    const { text, values } = parts(masterDataNameQuery('unit', '个', 3n));
    assert.ok(text.includes('id <>'));
    assert.ok(values.includes(3n));
    await findMasterDataByName(db, 'unit', '个', 3n);
  });
});

describe('disabledMessage', () => {
  it('引用路径短句：标签与名称两处插值，改口只需改这一处', () => {
    assert.equal(disabledMessage('品牌', 'Chint'), '品牌「Chint」已停用，请先在品牌管理中启用后再使用');
    assert.equal(disabledMessage('单位', '个'), '单位「个」已停用，请先在单位管理中启用后再使用');
  });

});

describe('archiveKeywordWhere', () => {
  it('关键字里的 LIKE 通配符全部转义（% / _ / 反斜杠）', () => {
    assert.deepEqual(archiveKeywordWhere('%'), {
      name: { contains: '\\%', mode: 'insensitive' },
    });
    assert.deepEqual(archiveKeywordWhere('a_b'), {
      name: { contains: 'a\\_b', mode: 'insensitive' },
    });

    assert.equal(archiveKeywordWhere('\\').name?.contains, '\\\\');
  });

  it('关键字缺省/空串 → 空 where（不加 name 条件，列表照常全量）', () => {
    assert.deepEqual(archiveKeywordWhere(undefined), {});
    assert.deepEqual(archiveKeywordWhere(''), {});
  });

  it('中文与大小写：原样进 contains，忽略大小写交给 DB 的 mode', () => {
    assert.deepEqual(archiveKeywordWhere('KG'), {
      name: { contains: 'KG', mode: 'insensitive' },
    });
  });
});