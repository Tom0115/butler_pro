import { test, expect, type Page } from '@playwright/test';
import { SALE_ITEM_KIND, dictionariesContracts, productContracts, salesContracts } from '@butler/api-contracts';
import type { ProductUpdateDto } from '@butler/api-contracts';
import { api, deleteProductById } from '../helpers/api';

// 品牌域业务契约护栏（2026-10-24）：六条不变式见 playwright.config.ts 头注释。
// 断言以 API + 检索行为为准（searchText 无直接读面，档案检索的命中/零命中即其外部
// 可见行为）；锚点自建自清，收尾把品牌/商品/库存复原到期初态。
//
// 命名注意：改名目标（乙）与锚点名（甲）无前缀包含关系——检索是 contains，
// 有前缀关系时"旧名零命中"断言恒假。乙永不挂商品（改名窗口内 brandId 不变），
// 上轮失败残留可安全删。商品导入路径的品牌解析（第三套忽略大小写实现）本批不覆盖。

const BRAND_A = 'e2e品牌锚甲'; // 长期锚点：商品挂它、改名来回切换
const BRAND_B = 'e2e品牌锚乙'; // 改名目标（两轮之间不存在）
const BRAND_TMP = 'e2e品牌临时'; // 删除用例：每轮建、用完删
const PRODUCT_CODE = 'BP-E2E';
const PRODUCT_NAME = 'e2e 品牌语义品';
const today = () => new Date().toISOString().slice(0, 10);

/** 按 brandId 找品牌（list 分页取首页 100 条内存过滤——品牌量级小，远小于 100） */
async function brandById(page: Page, id: string) {
  const r = await api(page, dictionariesContracts.brandList, { page: 1, pageSize: 100 });
  expect(r.code).toBe('OK');
  return r.data.list.find((b: any) => b.id === id);
}

/** 品牌编辑带乐观锁：先取当前 version 再提交，避免陈旧版本被 CAS 拒 */
async function updateBrand(
  page: Page,
  body: { id: string; name: string; status?: 'enabled' | 'disabled' },
) {
  const b = await brandById(page, body.id);
  expect(b).toBeTruthy();
  return api(page, dictionariesContracts.brandUpdate, { ...body, version: b.version });
}

/** 锚点品牌：找到即复用（停用则启用），不存在才建（替代已删除的 ensure 入口） */
async function ensureBrand(page: Page, name: string): Promise<string> {
  const list = await api(page, dictionariesContracts.brandList, { page: 1, pageSize: 100 });
  const hit = list.data.list.find((b: any) => b.name === name);
  if (hit) {
    if (hit.status === 'disabled') {
      const r = await updateBrand(page, { id: hit.id, name, status: 'enabled' });
      expect(r.code).toBe('OK');
    }
    return hit.id;
  }
  const created = await api(page, dictionariesContracts.brandCreate, { name });
  expect(created.code).toBe('OK');
  return created.data.id;
}

/** 档案检索命中数（keywords contains 走 products.search_text） */
async function productHits(page: Page, keywords: string): Promise<number> {
  const r = await api(page, productContracts.productList, { page: 1, pageSize: 5, keywords });
  expect(r.code).toBe('OK');
  return r.data.total as number;
}

async function stockOf(page: Page): Promise<string> {
  const r = await api(page, productContracts.productList, { page: 1, pageSize: 5, keywords: PRODUCT_NAME });
  expect(r.code).toBe('OK');
  expect(r.data.total).toBe(1);
  return r.data.list[0].stockQty as string;
}

// 编辑体：id / version 由 helper 统一注入，其余字段按用例覆盖
type ProductUpdateBody = Omit<ProductUpdateDto, 'id' | 'version'>;

// 商品编辑带乐观锁：先取当前 version 再提交（version 每次写自增，复用旧值即被判陈旧）
async function updateProduct(page: Page, id: string, body: ProductUpdateBody) {
  const d = await api(page, productContracts.productDetail, { id });
  expect(d.code).toBe('OK');
  return api(page, productContracts.productUpdate, { ...body, id, version: d.data.version });
}

test.describe.serial('品牌域业务契约', () => {
  let brandId: string;
  let productId: string;
  let unitId: string;

  test('b1 锚点准备（幂等）：品牌复用 + 商品挂锚 + 残留清理', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    // 上轮失败残留清场：乙存在则删（永不挂商品，安全）；停用态残留则先启用再删
    const list = await api(page, dictionariesContracts.brandList, { page: 1, pageSize: 100 });
    const staleB = list.data.list.find((b: any) => b.name === BRAND_B);
    if (staleB) {
      if (staleB.status === 'disabled') {
        await updateBrand(page, { id: staleB.id, name: BRAND_B, status: 'enabled' });
      }
      await api(page, dictionariesContracts.brandDelete, { id: staleB.id, version: staleB.version });
    }
    // 残留销售单作废（库存复原）
    const staleSales = await api(page, salesContracts.salesList, { page: 1, pageSize: 50, keyword: PRODUCT_NAME });
    for (const s of staleSales.data.list) {
      if (s.status === 'completed') {
        await api(page, salesContracts.salesCancel, { id: s.id, cancelReason: 'e2e 品牌护栏重试清场' });
      }
    }

    // 锚点幂等不变式：已有（enabled）直接复用，不重复建
    brandId = await ensureBrand(page, BRAND_A);
    const anchors = await api(page, dictionariesContracts.brandList, { page: 1, pageSize: 100 });
    expect(anchors.data.list.filter((b: any) => b.name === BRAND_A)).toHaveLength(1);

    // 商品锚点：找到即复用（挂锚点品牌）；不存在则建（期初 0）
    const units = await api(page, dictionariesContracts.unitList, {});
    unitId = units.data.list[0].id;
    const existing = await api(page, productContracts.productList, { page: 1, pageSize: 5, keywords: PRODUCT_NAME });
    if (existing.data.total === 0) {
      const created = await api(page, productContracts.productCreate, {
        code: PRODUCT_CODE,
        name: PRODUCT_NAME,
        aliases: [],
        brandId,
        unitId,
        salePrice: '10',
        initialQty: '0',
      });
      expect(created.code).toBe('OK');
      productId = created.data.id;
    } else {
      productId = existing.data.list[0].id;
      const d = await api(page, productContracts.productDetail, { id: productId });
      unitId = d.data.unitId;
      // 复用轮若 brandId 漂移（历史原因），显式挂回锚点品牌
      if (existing.data.list[0].brandId !== brandId) {
        const fixed = await updateProduct(page, productId, {
          code: PRODUCT_CODE,
          name: PRODUCT_NAME,
          aliases: [],
          brandId,
          unitId,
          salePrice: existing.data.list[0].salePrice,
        });
        expect(fixed.code).toBe('OK');
      }
    }

    await expect(stockOf(page)).resolves.toBe('0.00');
  });

  test('b2 改名联动：档案 searchText 同事务重算（新旧名检索切换）', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    const expectHitsA = await productHits(page, BRAND_A);
    expect(expectHitsA).toBeGreaterThan(0); // 甲：当前名，档案可搜

    const rename = await updateBrand(page, { id: brandId, name: BRAND_B });
    expect(rename.code).toBe('OK');

    // 乙（新名）可搜、甲（旧名）零命中——searchText 已按新名重算（甲乙无前缀包含关系）
    await expect.poll(() => productHits(page, BRAND_B)).toBeGreaterThan(0);
    expect(await productHits(page, BRAND_A)).toBe(0);

    // 改回：甲恢复可搜（锚点身份复原）
    const revert = await updateBrand(page, { id: brandId, name: BRAND_A });
    expect(revert.code).toBe('OK');
    await expect.poll(() => productHits(page, BRAND_A)).toBeGreaterThan(0);
    expect(await productHits(page, BRAND_B)).toBe(0);
  });

  test('b3 快照冻结：历史单据行品牌名与行级检索不随改名回填', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    // 建单（此刻行快照 brandName = 甲）
    const sale = await api(page, salesContracts.salesCreate, {
      customerId: null,
      saleDate: today(),
      remark: 'e2e 品牌快照锚点单（自动清理）',
      discountAmount: '0',
      items: [{ kind: SALE_ITEM_KIND.STANDARD, productId, qty: '1', preDiscountUnitPrice: '10', finalUnitPrice: '10', discountRate: '100.00', taxRate: '0.00', remark: null }],
    });
    expect(sale.code).toBe('OK');
    await expect(stockOf(page)).resolves.toBe('-1.00'); // 允许为负台账（C2）

    // 改名 → 乙
    await updateBrand(page, { id: brandId, name: BRAND_B });

    // 不变式一：历史行快照不回填——detail 行品牌仍是甲（行创建时点定格）
    const detail = await api(page, salesContracts.salesDetail, { id: sale.data.id });
    expect(detail.data.items[0].brand).toBe(BRAND_A);

    // 不变式二：行级检索冻结——旧名「甲」仍命中该单（行级 searchText = 当时形态）
    const hits = await api(page, salesContracts.salesList, { page: 1, pageSize: 10, keyword: BRAND_A });
    expect(hits.code).toBe('OK');
    const hitIds = hits.data.list.map((s: any) => s.id);
    expect(hitIds).toContain(sale.data.id);

    // 对照组：档案检索此刻是乙（档案=现在形态，与行快照=当时形态分道扬镳）
    expect(await productHits(page, BRAND_B)).toBeGreaterThan(0);

    // 复原：改回甲 + 作废销售单（库存冲回 0）
    await updateBrand(page, { id: brandId, name: BRAND_A });
    const cancel = await api(page, salesContracts.salesCancel, { id: sale.data.id, cancelReason: 'e2e 品牌护栏收尾' });
    expect(cancel.code).toBe('OK');
    await expect(stockOf(page)).resolves.toBe('0.00');
  });

  test('b4 停用语义：新引用拒 BRAND_DISABLED + 停用档占名拒 BRAND_EXISTS + 编辑沿用放行', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await updateBrand(page, { id: brandId, name: BRAND_A, status: 'disabled' });

    // 新引用：新商品挂停用品牌 → BRAND_DISABLED
    const create = await api(page, productContracts.productCreate, {
      code: 'BP-E2E-DENY',
      name: 'e2e 品牌停用拒锚点品',
      aliases: [],
      brandId,
      unitId,
      salePrice: '10',
    });
    expect(create.code).toBe('DICTIONARY_BRAND_DISABLED');

    // 停用档仍占名：再建同名品牌 → BRAND_EXISTS（杜绝重复档案）
    const dupDisabled = await api(page, dictionariesContracts.brandCreate, { name: BRAND_A });
    expect(dupDisabled.code).toBe('DICTIONARY_BRAND_EXISTS');

    // 编辑沿用放行（retained：dto.brandId === 原 brandId → 停用不拦）
    const d = await api(page, productContracts.productDetail, { id: productId });
    const update = await updateProduct(page, productId, {
      code: PRODUCT_CODE,
      name: PRODUCT_NAME,
      aliases: [],
      brandId, // 同值沿用
      unitId,
      salePrice: d.data.salePrice,
    });
    expect(update.code).toBe('OK');
    expect(update.data.brandName).toBe(BRAND_A);

    // 启用恢复
    await updateBrand(page, { id: brandId, name: BRAND_A, status: 'enabled' });
    const restored = await brandById(page, brandId);
    expect(restored.status).toBe('enabled');
  });

  test('b5 删除双防线：无引用可删 + 引用存在预检 IN_USE 拒', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    // 无引用：临时品牌建了就删
    const created = await api(page, dictionariesContracts.brandCreate, { name: BRAND_TMP });
    expect(created.code).toBe('OK');
    const del = await api(page, dictionariesContracts.brandDelete, { id: created.data.id, version: created.data.version });
    expect(del.code).toBe('OK');
    const list = await api(page, dictionariesContracts.brandList, { keyword: BRAND_TMP });
    expect(list.data.list.length).toBe(0);

    // 有引用：锚点品牌被 BP-E2E 商品引用 → IN_USE 拒（引用存在预检，不承诺引用计数文案）。
    // 用自身锚点断言（族间零耦合——不依赖别族锚点的引用状态）
    const anchor = await brandById(page, brandId);
    expect(anchor).toBeTruthy();
    const denied = await api(page, dictionariesContracts.brandDelete, {
      id: brandId,
      version: anchor.version,
    });
    expect(denied.code).toBe('PRODUCT_IN_USE');
    expect(denied.message).toContain('引用');
  });

  test('b6 差量语义：不传=不改（品牌/别名/规格/库存下限保持）+ 显式 null=清空', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    // 铺底：全量 update 置已知终态（别名/规格/库存下限各挂一个可断言值）
    const seed = await updateProduct(page, productId, {
      code: PRODUCT_CODE,
      name: PRODUCT_NAME,
      aliases: ['品牌语义别名'],
      brandId,
      spec: '测规格',
      unitId,
      salePrice: '12',
      minStock: '1',
    });
    expect(seed.code).toBe('OK');

    // 差量 update：只传必填项（id/version/code/name/unitId/salePrice），其余全部省略
    const partial = await updateProduct(page, productId, {
      code: PRODUCT_CODE,
      name: PRODUCT_NAME,
      unitId,
      salePrice: '11',
    });
    expect(partial.code).toBe('OK');
    expect(partial.data.brandName).toBe(BRAND_A); // 品牌未被静默清空（契约收敛的核心断言）
    const d = await api(page, productContracts.productDetail, { id: productId });
    expect(d.data.brandName).toBe(BRAND_A);
    expect(d.data.spec).toBe('测规格');
    expect(d.data.minStock).toBe('1.00');
    expect(d.data.salePrice).toBe('11.00'); // 覆盖的字段照常生效

    // 显式 null = 清空（清空语义保留，只是不再与"不传"混同）
    const cleared = await updateProduct(page, productId, {
      code: PRODUCT_CODE,
      name: PRODUCT_NAME,
      brandId: null,
      unitId,
      salePrice: '12',
    });
    expect(cleared.code).toBe('OK');
    expect(cleared.data.brandName).toBe(null);

    // 复原到锚点期初态（挂回品牌 + 清掉 b6 铺底字段——商品列表基线行恒定）
    const restore = await updateProduct(page, productId, {
      code: PRODUCT_CODE,
      name: PRODUCT_NAME,
      aliases: [],
      brandId,
      spec: null,
      unitId,
      salePrice: '12',
      minStock: null,
    });
    expect(restore.code).toBe('OK');
  });

  test('b6b 导入路径品牌解析：缺失即拒、显式建档按名命中、改名后新名命中、停用拒', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const IMP_BRAND = 'e2e导入品牌丙';
    const IMP_BRAND2 = 'e2e导入品牌丙丁';
    const IMP_PRODUCT = 'e2e 导入解析品甲';
    const IMP_PRODUCT2 = 'e2e 导入解析品乙';

    const units = await api(page, dictionariesContracts.unitList, {});
    const unitName = units.data.list[0].name;

    // 清场：先删上轮遗留导入品，再删残留品牌（品牌无引用才可删）
    for (const kw of [IMP_PRODUCT, IMP_PRODUCT2]) {
      const l = await api(page, productContracts.productList, { page: 1, pageSize: 20, keywords: kw });
      for (const p of l.data.list) await deleteProductById(page, p.id);
    }
    for (const name of [IMP_BRAND, IMP_BRAND2]) {
      const l = await api(page, dictionariesContracts.brandList, { page: 1, pageSize: 100, keyword: name });
      for (const b of l.data.list) {
        await api(page, dictionariesContracts.brandDelete, { id: b.id, version: b.version });
      }
    }

    // 1) 缺失品牌名导入 → 行级拒（commit 端点不 auto-create 字典，a13fa2ae 起 missing 即 DICTIONARY_BRAND_NOT_FOUND）
    const missing1 = await api(page, productContracts.productImportCommit, {
      rows: [{ name: IMP_PRODUCT, brandName: IMP_BRAND, unitName, salePrice: '10' }],
      options: {},
    });
    expect(missing1.code).toBe('OK');
    expect(missing1.data.summary.imported).toBe(0);
    expect(missing1.data.summary.failed).toBe(1);
    expect(missing1.data.results[0].issues.map((i: any) => i.message).join(' ')).toContain('不存在');

    // 2) 显式建档后按名导入 → 命中该品牌并挂上（两段式检索能按品牌名命中）
    const impBrandId = await ensureBrand(page, IMP_BRAND);
    const imp1 = await api(page, productContracts.productImportCommit, {
      rows: [{ name: IMP_PRODUCT, brandName: IMP_BRAND, unitName, salePrice: '10' }],
      options: {},
    });
    expect(imp1.code).toBe('OK');
    expect(imp1.data.summary.imported).toBe(1);
    const hits1 = await api(page, productContracts.productList, { page: 1, pageSize: 20, keywords: IMP_BRAND });
    expect(hits1.data.total).toBeGreaterThan(0);
    const p1 = hits1.data.list.find((p: any) => p.name === IMP_PRODUCT);
    expect(p1).toBeTruthy();
    const d1 = await api(page, productContracts.productDetail, { id: p1.id });
    expect(d1.data.brandName).toBe(IMP_BRAND);

    // 3) 品牌改名后，按新名导入 → 命中已有品牌（不重复新建），商品挂新名
    const renamed = await updateBrand(page, { id: impBrandId, name: IMP_BRAND2 });
    expect(renamed.code).toBe('OK');
    const imp2 = await api(page, productContracts.productImportCommit, {
      rows: [{ name: IMP_PRODUCT2, brandName: IMP_BRAND2, unitName, salePrice: '10' }],
      options: {},
    });
    expect(imp2.data.summary.imported).toBe(1);
    const hits2 = await api(page, productContracts.productList, { page: 1, pageSize: 20, keywords: IMP_PRODUCT2 });
    const p2 = hits2.data.list.find((p: any) => p.name === IMP_PRODUCT2);
    const d2 = await api(page, productContracts.productDetail, { id: p2.id });
    expect(d2.data.brandName).toBe(IMP_BRAND2);
    // 不因导入而多建同名品牌
    const dupBrands = await api(page, dictionariesContracts.brandList, { page: 1, pageSize: 100, keyword: IMP_BRAND2 });
    expect(dupBrands.data.total).toBe(1);

    // 4) 停用品牌 → 导入行级拒（message 含停用），不新建商品
    const dis = await updateBrand(page, { id: impBrandId, name: IMP_BRAND2, status: 'disabled' });
    expect(dis.code).toBe('OK');
    const imp3 = await api(page, productContracts.productImportCommit, {
      rows: [{ name: 'e2e 导入解析品丙', brandName: IMP_BRAND2, unitName, salePrice: '10' }],
      options: {},
    });
    expect(imp3.data.summary.failed).toBe(1);
    expect(
      imp3.data.results[0].issues.map((i) => i.message).join(' '),
    ).toContain('停用');
    await updateBrand(page, { id: impBrandId, name: IMP_BRAND2, status: 'enabled' });

    // 清理：删导入品（无库存/流水）→ 删品牌
    for (const pid of [p1.id, p2.id]) await deleteProductById(page, pid);
    const impBrandNow = await brandById(page, impBrandId);
    expect(impBrandNow).toBeTruthy();
    const delBrand = await api(page, dictionariesContracts.brandDelete, {
      id: impBrandId,
      version: impBrandNow.version,
    });
    expect(delBrand.code).toBe('OK');
  });

  test('b6c 品牌搜索：管理页与下拉都能按拼音/首字母命中', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    // 管理页搜索：全拼 pinpai（品牌锚甲）
    const byPinyin = await api(page, dictionariesContracts.brandList, {
      page: 1,
      pageSize: 100,
      keyword: 'pinpai',
    });
    expect(byPinyin.code).toBe('OK');
    expect(byPinyin.data.list.some((b: any) => b.id === brandId)).toBe(true);

    // 管理页搜索：首字母 ppmj
    const byInitials = await api(page, dictionariesContracts.brandList, {
      page: 1,
      pageSize: 100,
      keyword: 'ppmj',
    });
    expect(byInitials.data.list.some((b: any) => b.id === brandId)).toBe(true);

    // 品牌下拉：无入参全量返回含该品牌，searchText 回传给前端本地 filter
    const options = await api(page, dictionariesContracts.brandOptions);
    const hit = options.data.list.find((b: any) => b.id === brandId);
    expect(hit).toBeTruthy();
    expect(hit.searchText).toContain('pinpai');
  });

  test('b7 收尾恒等式：库存 0 + 锚点品牌 enabled 且复名 + 乙/临时不存在', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await expect(stockOf(page)).resolves.toBe('0.00');
    const anchor = await brandById(page, brandId);
    expect(anchor.name).toBe(BRAND_A);
    expect(anchor.status).toBe('enabled');
    const leftovers = await api(page, dictionariesContracts.brandList, { keyword: 'e2e品牌锚乙' });
    expect(leftovers.data.list.length).toBe(0);
    // 差量试验复原核验：规格/下限已清回、售价回锚点价（商品列表基线恒定）
    const d = await api(page, productContracts.productDetail, { id: productId });
    expect(d.data.spec).toBe(null);
    expect(d.data.minStock).toBe(null);
    expect(d.data.salePrice).toBe('12.00');
  });
});
