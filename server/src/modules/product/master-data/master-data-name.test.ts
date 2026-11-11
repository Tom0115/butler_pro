import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { BRAND_STATUS, ERR, UNIT_STATUS } from '@butler/api-contracts';
import {
  refineNameConflict,
  masterDataNameQuery,
  archiveKeywordWhere,
  disabledMessage,
  disabledNameConflictMessage,
  findMasterDataByName,
  type ArchiveNameConflictDetails,
  type MasterDataDb,
  type MasterDataRow,
} from './master-data-shared.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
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

describe('refineNameConflict', () => {
  const existsErr = (code: string) => new BizException(code, 'x');

  it('品牌重名：回查命中启用项 → 抛 BRAND_EXISTS「品牌名称已存在」', async () => {
    const db = stubDb({ raw: [{ id: 1n, name: 'Chint', status: BRAND_STATUS.ENABLED }] });
    await assert.rejects(
      refineNameConflict(db, 'brand', '品牌', 'chint', existsErr(ERR.PRODUCT.BRAND_EXISTS)),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.BRAND_EXISTS);
        assert.equal(e.bizMessage, '品牌名称已存在');
        return true;
      },
    );
  });

  it('单位重名：抛 UNIT_EXISTS', async () => {
    const db = stubDb({ raw: [{ id: 3n, name: '个', status: UNIT_STATUS.ENABLED }] });
    await assert.rejects(
      refineNameConflict(db, 'unit', '单位', '个', existsErr(ERR.PRODUCT.UNIT_EXISTS)),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.UNIT_EXISTS);
        return true;
      },
    );
  });

  it('撞到停用项：码不变，文案指出"被停用档占用"并给三条信息', async () => {
    const db = stubDb({ raw: [{ id: 5n, name: '旧品牌', status: BRAND_STATUS.DISABLED }] });
    await assert.rejects(
      refineNameConflict(db, 'brand', '品牌', '旧品牌', existsErr(ERR.PRODUCT.BRAND_EXISTS)),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.BRAND_EXISTS, '停用不换码：仍是"已存在"');
        assert.equal(e.bizMessage, disabledNameConflictMessage('品牌', '旧品牌'));
        assert.ok(e.bizMessage.includes('启用'), '提示要能指导下一步动作');
        assert.ok(e.bizMessage.includes('隐藏停用品牌'), '必须说清为什么在管理页看不到它');
        const details = e.bizDetails as ArchiveNameConflictDetails;
        assert.equal(details.reason, 'archive_disabled_conflict');
        assert.deepEqual(details.existing, { id: 5, name: '旧品牌', status: 'disabled' });
        return true;
      },
    );
  });

  it('单位停用项同样走单源文案（标签与档名两处插值）', async () => {
    const db = stubDb({ raw: [{ id: 6n, name: '箱', status: UNIT_STATUS.DISABLED }] });
    await assert.rejects(
      refineNameConflict(db, 'unit', '单位', '箱', existsErr(ERR.PRODUCT.UNIT_EXISTS)),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(
          e.bizMessage,
          '单位「箱」已存在但处于停用状态：在单位管理中取消勾选「隐藏停用单位」即可看到并启用它（启用后就是这条档案），或换一个名称',
        );
        return true;
      },
    );
  });

  it('撞启用项：通用文案 + details.reason=archive_name_taken（不含隐藏停用指引）', async () => {
    const db = stubDb({ raw: [{ id: 7n, name: '瓶', status: UNIT_STATUS.ENABLED }] });
    await assert.rejects(
      refineNameConflict(db, 'unit', '单位', '瓶', existsErr(ERR.PRODUCT.UNIT_EXISTS)),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizMessage, '单位名称已存在');
        assert.ok(!e.bizMessage.includes('隐藏停用'), '启用档不需要"看不到"的解释');
        const details = e.bizDetails as ArchiveNameConflictDetails;
        assert.equal(details.reason, 'archive_name_taken');
        assert.deepEqual(details.existing, { id: 7, name: '瓶', status: 'enabled' });
        return true;
      },
    );
  });

  it('撞键但并发又删了（回查不到）：仍抛同码通用文案，details.existing 为 null', async () => {
    const db = stubDb({ raw: [], rows: [] });
    await assert.rejects(
      refineNameConflict(db, 'brand', '品牌', 'x', existsErr(ERR.PRODUCT.BRAND_EXISTS)),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.BRAND_EXISTS);
        assert.equal(e.bizMessage, '品牌名称已存在');
        const details = e.bizDetails as ArchiveNameConflictDetails;
        assert.equal(details.reason, 'archive_name_taken');
        assert.equal(details.existing, null);
        return true;
      },
    );
  });

  it('非重名错误（notFound / 未知）原样上抛，不改写', async () => {
    const db = stubDb({ raw: [], rows: [] });
    const boom = new Error('boom');
    await assert.rejects(
      refineNameConflict(db, 'brand', '品牌', 'x', boom),
      (e: unknown) => e === boom,
    );
    const notFound = existsErr(ERR.PRODUCT.BRAND_NOT_FOUND);
    await assert.rejects(
      refineNameConflict(db, 'brand', '品牌', 'x', notFound),
      (e: unknown) => e === notFound,
    );
  });
});

describe('disabledMessage / disabledNameConflictMessage', () => {
  it('引用路径短句：标签与名称两处插值，改口只需改这一处', () => {
    assert.equal(disabledMessage('品牌', 'Chint'), '品牌「Chint」已停用，请先在品牌管理中启用后再使用');
    assert.equal(disabledMessage('单位', '个'), '单位「个」已停用，请先在单位管理中启用后再使用');
  });

  it('撞名句比引用句多答"为什么看不到"：两句都含档名与启用，只有撞名句提隐藏停用', () => {
    for (const label of ['品牌', '单位']) {
      const ref = disabledMessage(label, '瓶');
      const conflict = disabledNameConflictMessage(label, '瓶');
      assert.ok(ref.includes(`${label}「瓶」`) && conflict.includes(`${label}「瓶」`), '两句都要点名档案');
      assert.ok(ref.includes('启用') && conflict.includes('启用'), '两句都要给启用这条出路');
      assert.ok(!ref.includes('隐藏停用'), '引用句不写界面位置（导入行级反馈会过期）');
      assert.ok(conflict.includes(`隐藏停用${label}`), '撞名句必须说清在哪能看到它');
      assert.ok(conflict.includes('或换一个名称'), '撞名句要给不改名的第二条出路');
    }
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
