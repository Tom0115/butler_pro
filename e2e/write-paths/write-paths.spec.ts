import { test, expect, type Page } from '@playwright/test';
import {
  masterDataContracts,
  fundContracts,
  customerContracts,
  inventoryContracts,
  productContracts,
  purchaseContracts,
  salesContracts,
} from '@butler/api-contracts';
import { api } from '../helpers/api';
import type { ProductUpdateDto } from '@butler/api-contracts';

// 写路径业务契约护栏（2026-10-24）：补齐主数据与单据写路径的端到端覆盖——
// 客户/商品/单位/品牌 create+update 主干、重复拒（商品编码唯一 + 品牌/单位忽略
// 大小写预检）、编辑契约已 omit initialQty、进货 create 入库 → cancel 冲正、收款
// create 记账（余额公式）→ 组合校验拒 → cancel 复原。
// 断言以 API + 库存/余额数字为准（业务契约层，同 return-flow 模式）。
//
// 锚点固定身份复用（防视觉基线行漂移）：商品/客户/单位/品牌锚点找到即复用，
// 收尾把库存与余额复原到期初（0）——重试幂等。单据日期用真实今天，落在视觉
// 冻结窗（2026-01-15）之外，不污染单据类基线。

const PRODUCT_CODE = 'WP-E2E';
const PRODUCT_NAME = 'e2e 写路径锚点品';
const UNIT_NAME = 'e2e写路径个'; // 单位名上限 20 字符
const BRAND_NAME = 'e2e 写路径牌';
const CUSTOMER_NAME = 'e2e 写路径客户';
const SUPPLIER_NAME = 'e2e写路径供应商';
const today = () => new Date().toISOString().slice(0, 10);

/** 锚点商品当前库存（product/list 关键词精确命中锚点品） */
async function stockOf(page: Page): Promise<string> {
  const r = await api(page, productContracts.productList, { page: 1, pageSize: 5, keywords: PRODUCT_NAME });
  expect(r.code).toBe('OK');
  expect(r.data.total).toBe(1);
  return r.data.list[0].qty as string;
}

/** 锚点商品当前乐观锁版本（编辑契约 version 必填，每次写自增 → 连续编辑必须逐次取最新） */
async function productVersion(page: Page, id: number): Promise<number> {
  const d = await api(page, productContracts.productDetail, { id });
  expect(d.code).toBe('OK');
  return d.data.version as number;
}

/** 锚点客户往来余额（fund/customer-ledger；余额 = 应收 − 有效收款，负 = 预收） */
async function balanceOf(page: Page, customerId: number): Promise<string> {
  const r = await api(page, fundContracts.customerLedger, { customerId });
  expect(r.code).toBe('OK');
  return r.data.balance as string;
}

test.describe.serial('写路径业务契约', () => {
  let productId: number;
  let customerId: number;

  test('w1 锚点准备（幂等）：单位/品牌/商品/客户 ensure + 唯一性与大小写变体拒', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    // 重试清场：作废上一轮尝试残留的锚点单据，库存与余额回到期初
    const stalePurchases = await api(page, purchaseContracts.purchaseList, { page: 1, pageSize: 50, keyword: SUPPLIER_NAME });
    for (const p of stalePurchases.data.list) {
      if (p.status === 'completed') {
        await api(page, purchaseContracts.purchaseCancel, { id: p.id, cancelReason: 'e2e 重试清场' });
      }
    }
    const stalePayments = await api(page, fundContracts.paymentList, { page: 1, pageSize: 50, keyword: CUSTOMER_NAME });
    for (const p of stalePayments.data.list) {
      if (p.customerName === CUSTOMER_NAME && p.status === 'completed') {
        await api(page, fundContracts.paymentCancel, { id: p.id, cancelReason: 'e2e 重试清场' });
      }
    }

    // 单位锚点：找到即复用
    let unitId: number;
    const units = await api(page, masterDataContracts.unitList, { keyword: UNIT_NAME });
    const unit = units.data.list.find((u: any) => u.name === UNIT_NAME);
    if (unit) {
      unitId = unit.id;
    } else {
      const created = await api(page, masterDataContracts.unitCreate, { name: UNIT_NAME });
      expect(created.code).toBe('OK');
      unitId = created.data.id;
    }

    // 单位忽略大小写预检：小写建成功 → 大写变体拒 → 大写关键字也搜得到 → 临时单位删除复原
    // 错误码按域取（2026-10-26）：此前品牌/单位共用 PRODUCT_CODE_EXISTS（字面意为"商品编码已存在"）
    const tmpUnit = await api(page, masterDataContracts.unitCreate, { name: 'wp-e2e-unit' });
    expect(tmpUnit.code).toBe('OK');
    const dupUnit = await api(page, masterDataContracts.unitCreate, { name: 'WP-E2E-UNIT' });
    expect(dupUnit.code).toBe('PRODUCT_UNIT_EXISTS');
    // 搜索与查重同口径忽略大小写（2026-10-25 行为对齐）
    const foundByUpper = await api(page, masterDataContracts.unitList, { keyword: 'WP-E2E-UNIT' });
    expect(foundByUpper.code).toBe('OK');
    expect(foundByUpper.data.list.some((u: any) => u.name === 'wp-e2e-unit')).toBe(true);
    const delTmp = await api(page, masterDataContracts.unitDelete, { id: tmpUnit.data.id, version: tmpUnit.data.version });
    expect(delTmp.code).toBe('OK');
    // 删除语义：三个档案域同口径——不存在即 NOT_FOUND，重复删除也报 NOT_FOUND。
    // 品牌 2026-11-04 去掉幂等例外，与单位/分类/商品一致（api.md 档案域写语义）
    const delAgain = await api(page, masterDataContracts.unitDelete, { id: tmpUnit.data.id, version: tmpUnit.data.version });
    expect(delAgain.code).toBe('PRODUCT_UNIT_NOT_FOUND');

    // 单位乐观锁（2026-10-29）：version=0 建、改一次自增到 1；陈旧 version 拒改也拒删。
    // 只碰本段自建的临时单位，用完即删
    const casUnit = await api(page, masterDataContracts.unitCreate, { name: 'wp-e2e-cas' });
    expect(casUnit.code).toBe('OK');
    expect(casUnit.data.version).toBe(0);
    const casUpdate = await api(page, masterDataContracts.unitUpdate, {
      id: casUnit.data.id,
      name: 'wp-e2e-cas',
      status: 'disabled',
      version: 0,
    });
    expect(casUpdate.code).toBe('OK');
    expect(casUpdate.data.version).toBe(1);
    expect(casUpdate.data.status).toBe('disabled');
    const staleUpdate = await api(page, masterDataContracts.unitUpdate, {
      id: casUnit.data.id,
      name: 'wp-e2e-cas',
      version: 0,
    });
    expect(staleUpdate.code).toBe('PRODUCT_UNIT_VERSION_CONFLICT');
    const staleDelete = await api(page, masterDataContracts.unitDelete, {
      id: casUnit.data.id,
      version: 0,
    });
    expect(staleDelete.code).toBe('PRODUCT_UNIT_VERSION_CONFLICT');
    const casDelete = await api(page, masterDataContracts.unitDelete, {
      id: casUnit.data.id,
      version: 1,
    });
    expect(casDelete.code).toBe('OK');

    // 关键字转义（2026-10-29）：% 是 LIKE 通配符，未转义时命中全表。
    // 断言"返回行都含 %"而不是"结果为空"——对库里已有的脏名字也成立
    const pctUnits = await api(page, masterDataContracts.unitList, { keyword: '%' });
    expect(pctUnits.code).toBe('OK');
    expect(pctUnits.data.list.every((u: any) => u.name.includes('%'))).toBe(true);

    // 品牌锚点：找到即复用
    let brandId: number;
    const brands = await api(page, masterDataContracts.brandList, { keyword: BRAND_NAME });
    const brand = brands.data.list.find((b: any) => b.name === BRAND_NAME);
    if (brand) {
      brandId = brand.id;
    } else {
      const created = await api(page, masterDataContracts.brandCreate, { name: BRAND_NAME });
      expect(created.code).toBe('OK');
      brandId = created.data.id;
    }

    // 品牌与单位同款：忽略大小写预检 + 大写关键字搜得到 → 临时品牌删除复原
    const tmpBrand = await api(page, masterDataContracts.brandCreate, { name: 'wp-e2e-brand' });
    expect(tmpBrand.code).toBe('OK');
    const dupBrand = await api(page, masterDataContracts.brandCreate, { name: 'WP-E2E-BRAND' });
    expect(dupBrand.code).toBe('PRODUCT_BRAND_EXISTS');
    const brandByUpper = await api(page, masterDataContracts.brandList, { keyword: 'WP-E2E-BRAND' });
    expect(brandByUpper.code).toBe('OK');
    expect(brandByUpper.data.list.some((b: any) => b.name === 'wp-e2e-brand')).toBe(true);
    const delBrand = await api(page, masterDataContracts.brandDelete, { id: tmpBrand.data.id, version: tmpBrand.data.version });
    expect(delBrand.code).toBe('OK');

    // 商品锚点：找到即复用；同码重键恒拒（confirmed=true 跳过名称相似怀疑弹窗，锚 DB 唯一索引）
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
    }
    const dupProduct = await api(page, productContracts.productCreate, {
      code: PRODUCT_CODE,
      name: `${PRODUCT_NAME} 变体`,
      aliases: [],
      brandId: null,
      unitId,
      salePrice: '10',
    });
    expect(dupProduct.code).toBe('PRODUCT_CODE_EXISTS');

    // 客户锚点：找到即复用
    const customers = await api(page, customerContracts.customerList, { page: 1, pageSize: 50, keyword: CUSTOMER_NAME });
    const customer = customers.data.list.find((c: any) => c.name === CUSTOMER_NAME);
    if (customer) {
      customerId = customer.id;
    } else {
      const created = await api(page, customerContracts.customerCreate, { name: CUSTOMER_NAME, remark: 'e2e 锚点（自动维护）' });
      expect(created.code).toBe('OK');
      customerId = created.data.id;
    }

    await expect(stockOf(page)).resolves.toBe('0.00');
    await expect(balanceOf(page, customerId)).resolves.toBe('0.00');
  });

  // 单位列表三项增强（2026-10-29）：状态筛选 / 引用商品可见性 / 批量启停与删除。
  // 破坏性操作只碰本段自建的临时单位；锚点单位只作为「被引用 → skipped」的证据（skipped 不改数据）
  test('w1b 单位列表筛选 + 引用可见性 + 批量启停/删除', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const a = await api(page, masterDataContracts.unitCreate, { name: 'wp-e2e-batch-a' });
    const b = await api(page, masterDataContracts.unitCreate, { name: 'wp-e2e-batch-b' });
    expect(a.code).toBe('OK');
    expect(b.code).toBe('OK');
    const tempIds: number[] = [a.data.id, b.data.id];
    const anchorId = (await api(page, masterDataContracts.unitList, { keyword: UNIT_NAME })).data.list[0].id;

    // 服务端分页：pageSize=1 只回一行，total 不受分页影响（与品牌同构）
    const firstPage = await api(page, masterDataContracts.unitList, { page: 1, pageSize: 1 });
    expect(firstPage.code).toBe('OK');
    expect(firstPage.data.list.length).toBe(1);
    expect(firstPage.data.total).toBeGreaterThan(1);

    // 引用可见性：列表行自带 productCount（临时单位 0；一次 groupBy 取回，不逐行 count）
    const temps = await api(page, masterDataContracts.unitList, { keyword: 'wp-e2e-batch-' });
    expect(temps.code).toBe('OK');
    expect(temps.data.list.every((u: any) => typeof u.productCount === 'number')).toBe(true);
    expect(temps.data.list.filter((u: any) => tempIds.includes(u.id)).every((u: any) => u.productCount === 0)).toBe(true);

    // 批量启停：updated 计真实变化行，重复提交不漂 version
    const off = await api(page, masterDataContracts.unitBatchStatus, { ids: tempIds, status: 'disabled' });
    expect(off.code).toBe('OK');
    expect(off.data.updated).toBe(2);
    const again = await api(page, masterDataContracts.unitBatchStatus, { ids: tempIds, status: 'disabled' });
    expect(again.code).toBe('OK');
    expect(again.data.updated).toBe(0);

    // 状态筛选（前端「隐藏停用单位」= 传 status:enabled）：停用档只在 disabled 下可见
    const disabled = await api(page, masterDataContracts.unitList, { keyword: 'wp-e2e-batch-', status: 'disabled' });
    expect(disabled.data.list.length).toBe(2);
    const enabled = await api(page, masterDataContracts.unitList, { keyword: 'wp-e2e-batch-', status: 'enabled' });
    expect(enabled.data.list.length).toBe(0);

    // 引用明细：锚点单位能查到锚点商品；单位不存在报 NOT_FOUND（不是静默空抽屉）
    const usage = await api(page, masterDataContracts.unitUsage, { id: anchorId, page: 1, pageSize: 20 });
    expect(usage.code).toBe('OK');
    expect(usage.data.total).toBeGreaterThanOrEqual(1);
    expect(usage.data.list.some((p: any) => p.code === PRODUCT_CODE)).toBe(true);
    const missingUsage = await api(page, masterDataContracts.unitUsage, { id: 99999999 });
    expect(missingUsage.code).toBe('PRODUCT_UNIT_NOT_FOUND');

    // 批量删除：被引用的锚点单位跳过（不删）、不存在的行也跳过，临时单位照删。
    // anchorId 故意带两遍：契约的 idListField 按集合去重，重复只该出现一条 skipped
    const batchDel = await api(page, masterDataContracts.unitBatchDelete, {
      ids: [...tempIds, anchorId, anchorId, 99999999],
    });
    expect(batchDel.code).toBe('OK');
    expect(batchDel.data.deleted).toBe(2);
    expect(batchDel.data.skipped.length).toBe(2);
    const reasons = batchDel.data.skipped.map((s: any) => s.reason);
    // 引用原因带引用数（服务端口径：`已被 N 个商品引用`）——只锚形状不锚具体 N：
    // N 随锚点品被哪些用例挂上去而变，写死数字会让不相干的加用例连带本行变红
    expect(reasons.some((r: string) => /^已被 \d+ 个商品引用$/.test(r))).toBe(true);
    expect(reasons).toContain('不存在或已被删除');
    const anchorStill = await api(page, masterDataContracts.unitList, { keyword: UNIT_NAME });
    expect(anchorStill.data.list.some((u: any) => u.id === anchorId)).toBe(true);

    // 批量口径对重放友好：再删一次 → 全部 skipped、deleted=0（单删仍是 NOT_FOUND 非幂等）
    const reDel = await api(page, masterDataContracts.unitBatchDelete, { ids: tempIds });
    expect(reDel.code).toBe('OK');
    expect(reDel.data.deleted).toBe(0);
    expect(reDel.data.skipped.length).toBe(2);
  });

  test('w2 商品编辑：改价生效 + 编辑契约无 initialQty（库存不动）', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    // brandId 照旧显式回传（前端编辑表单发全量快照）。注意语义已经变了：契约里它是
    // nullableIdField().optional()——**省略 = 不改**（不是清空），与 categoryId/purchasePrice 同为三态口径；
    // 显式 null 才是解除引用。这里回传是为了让「品牌引用没被写丢」这条断言有真实输入。
    // ensure 幂等拿锚点品牌 id，顺带自愈历史轮被清空的引用
    const brandId = (await api(page, masterDataContracts.brandEnsure, { name: BRAND_NAME })).data.id;
    const r = await api(page, productContracts.productUpdate, {
      id: productId,
      version: await productVersion(page, productId),
      code: PRODUCT_CODE,
      name: PRODUCT_NAME,
      aliases: [],
      brandId,
      unitId: (await api(page, masterDataContracts.unitList, { keyword: UNIT_NAME })).data.list[0].id,
      salePrice: '12',
      // initialQty 已从编辑契约 omit（ProductUpdateSchema）：期初库存仅新建有效，
      // 编辑契约根本没有该字段——库存不动的保证是"字段不存在"，不是"传了忽略"
    });
    expect(r.code).toBe('OK');
    expect(r.data.brandName).toBe(BRAND_NAME); // 品牌引用保持（不再被静默清空）
    const d = await api(page, productContracts.productDetail, { id: productId });
    expect(d.data.salePrice).toBe('12.00');
    await expect(stockOf(page)).resolves.toBe('0.00'); // 期初库存仅新建有效
  });

  // 编辑唯一性（3.1，2026-11-02 改数据库硬约束）：把行改成与别人同「名称+规格+品牌」被唯一索引拒、
  // 同名不同规格合法放行、排除自身（改成自己的键不冲突）。靶品名刻意不含锚点品名分词（搜索多关键词 AND——
  // 含 'e2e' 但不含 '写路径锚点品'，双 token 不会命中），否则 stockOf 的 total===1 被污染。
  test('w2b 编辑唯一性：撞同名同规格被拒 + 同名不同规格放行 + 排除自身', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    const brandId = (await api(page, masterDataContracts.brandEnsure, { name: BRAND_NAME })).data.id;
    const unitId = (await api(page, masterDataContracts.unitList, { keyword: UNIT_NAME })).data.list[0].id;
    // 撞名靶品 find-or-create（幂等锚点同款）
    const DUP_NAME = 'e2e 编辑查重靶';
    const found = await api(page, productContracts.productList, { page: 1, pageSize: 5, keywords: DUP_NAME });
    expect(found.code).toBe('OK');
    const anchor = () => found.data.list.find((p: any) => p.name === DUP_NAME && p.spec === '500g');
    // 靶品只在本例存活期间需要：测完删掉，否则它作为一行商品常驻商品列表，
    // 每轮新建还换 id/时间戳——视觉基线拍的是列表行，多一行就是一次永久漂移
    // （2026-11-01：库里扫出 5 个这种"用过即弃"的残留商品）
    let dupId: number | null = anchor()?.id ?? null;
    try {
      if (!anchor()) {
        const created = await api(page, productContracts.productCreate, {
          code: 'WP-E2E-D2', name: DUP_NAME, aliases: [], brandId, spec: '500g', unitId,
          salePrice: '9',
        });
        expect(created.code).toBe('OK');
        dupId = created.data.id;
      }
      // 乐观锁令牌逐次跟随：每次成功写 version +1，复用同一个旧值会让第二次起全判
      // PRODUCT_VERSION_CONFLICT（被拦下的尝试不写库、不涨版本，重取无副作用）
      const patch = async (
        body: Partial<Omit<ProductUpdateDto, 'id' | 'version' | 'unitId' | 'salePrice'>>,
      ) =>
        api(page, productContracts.productUpdate, {
          id: productId,
          version: await productVersion(page, productId),
          code: PRODUCT_CODE,
          aliases: [],
          brandId,
          unitId,
          salePrice: '12',
          ...body,
        });
      // 改名+改规格撞靶品（名称+规格+品牌全同）→ 唯一索引拒绝，并把占用者的编码带出来
      const hit = await patch({ name: DUP_NAME, spec: '500g' });
      expect(hit.code).toBe('PRODUCT_NAME_DUPLICATED');
      expect(hit.message).toContain('已存在同名同规格');
      expect(hit.message).toContain('WP-E2E-D2');
      // 同名不同规格是合法常态：换个规格就放行（不再有 interrupted 式确认弹窗）
      const ok = await patch({ name: DUP_NAME, spec: '500g-2' });
      expect(ok.code).toBe('OK');
      // 复原锚点品名（无碰撞 → 直接放行）
      const restore = await patch({ name: PRODUCT_NAME, spec: null });
      expect(restore.code).toBe('OK');
      // 排除自身：把规格改成没人和他撞的值——若把「自己」也算进冲突，这里会误报
      const specOnly = await patch({ name: PRODUCT_NAME, spec: '777g' });
      expect(specOnly.code).toBe('OK');
      const back = await patch({ name: PRODUCT_NAME, spec: null });
      expect(back.code).toBe('OK');
    } finally {
      // 清理不放 expect：失败会掩盖上面的真正断言；漏删只会让下轮 find-or-create 复用同一行
      if (dupId != null) await api(page, productContracts.productDelete, { id: dupId });
    }
  });

  // 乐观锁的真实 HTTP 行为（2026-11-04）：契约里 version 必填、服务端按 version 做 CAS——被拦下的写
  // 必须「一行不写、令牌不涨」，否则用户按提示重试时会撞上自己根本没看到的改动。单测在同目录的
  // server/src/modules/product/item/product.service.update.test.ts；这里锁的是「经 HTTP 一路走到落库」这层。
  test('w2c 编辑乐观锁：陈旧 version 被拒且不写库，取最新令牌即成功', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    const brandId = (await api(page, masterDataContracts.brandEnsure, { name: BRAND_NAME })).data.id;
    const unitId = (await api(page, masterDataContracts.unitList, { keyword: UNIT_NAME })).data.list[0].id;
    // 编辑契约收全量快照（前端编辑表单就这么发），只有 version 逐次跟随
    const snapshot = (version: number, salePrice: string) => ({
      id: productId,
      version,
      code: PRODUCT_CODE,
      name: PRODUCT_NAME,
      aliases: [],
      brandId,
      unitId,
      salePrice,
    });

    const token = await productVersion(page, productId);
    // 差一位就整体拒：判据是 version 相等，不是「大于」也不是时间戳
    const stale = await api(page, productContracts.productUpdate, snapshot(token + 1, '13'));
    expect(stale.code).toBe('PRODUCT_VERSION_CONFLICT');
    expect(stale.message).toContain('已被他人修改');

    // 被拒 = 什么都没写：价格与令牌都停在原处
    const afterStale = await api(page, productContracts.productDetail, { id: productId });
    expect(afterStale.data.salePrice).toBe('12.00');
    expect(afterStale.data.version).toBe(token);

    // 拿最新令牌改价 → 成功且令牌 +1（一次写成功就作废旧令牌）
    const ok = await api(page, productContracts.productUpdate, snapshot(token, '13'));
    expect(ok.code).toBe('OK');
    expect(ok.data.version).toBe(token + 1);
    // 旧令牌不能重放：同一 version 再提交一次必拒（这是「两个人同时编辑」的第二个人会看到的）
    const replay = await api(page, productContracts.productUpdate, snapshot(token, '12'));
    expect(replay.code).toBe('PRODUCT_VERSION_CONFLICT');
    // 复原锚点价（w2 约定的 12.00），令牌继续跟随
    const back = await api(page, productContracts.productUpdate, snapshot(token + 1, '12'));
    expect(back.code).toBe('OK');
    expect(back.data.salePrice).toBe('12.00');
  });

  test('w3 客户编辑：联系方式改写 + detail 存档', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    const r = await api(page, customerContracts.customerUpdate, {
      id: customerId,
      name: CUSTOMER_NAME,
      contact: 'e2e 联系人',
      phone: '13800000000',
    });
    expect(r.code).toBe('OK');
    const d = await api(page, customerContracts.customerDetail, { id: customerId });
    expect(d.data.contact).toBe('e2e 联系人');
    expect(d.data.phone).toBe('13800000000');
    expect(d.data.name).toBe(CUSTOMER_NAME);
  });

  test('w4 进货单：create 入库 5 → cancel 冲正归零', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    const r = await api(page, purchaseContracts.purchaseCreate, {
      supplierName: SUPPLIER_NAME,
      purchaseDate: today(),
      remark: 'e2e 写路径锚点单（自动清理）',
      items: [{ productId, qty: '5', unitPrice: '2' }],
    });
    expect(r.code).toBe('OK');
    await expect(stockOf(page)).resolves.toBe('5.00');

    const c = await api(page, purchaseContracts.purchaseCancel, { id: r.data.id, cancelReason: 'e2e 收尾冲正' });
    expect(c.code).toBe('OK');
    await expect(stockOf(page)).resolves.toBe('0.00');
  });

  // 换单位的库存门槛（2026-11-04）：单位是库存的度量衡，换掉等于让存量数量的语义静默漂移，
  // 所以「有库存或有流水」一律拒（要清零走库存调整，不是改档案）。锚点品在 w4 之后必然是
  // 「库存 0、流水 2 条」——正好是「qty 为 0 但流水在」这条最容易漏判的分支。
  test('w4b 换单位：有流水的商品被拒（PRODUCT_HAS_STOCK），事务整体回滚', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    // 前置（不是可选项）：没有流水的话下面这次写会真的把锚点品单位换掉——那正是本用例不该发生的事
    const recs = await api(page, inventoryContracts.recordList, { page: 1, pageSize: 1, productId });
    expect(recs.code).toBe('OK');
    expect(recs.data.total).toBeGreaterThan(0);

    const d0 = await api(page, productContracts.productDetail, { id: productId });
    const token = d0.data.version as number;
    const unit0 = d0.data.unitId as number;
    const brandId = (await api(page, masterDataContracts.brandEnsure, { name: BRAND_NAME })).data.id;

    // 换单位要一个「另一个真实且启用」的单位：临时建一个，收尾删掉（被拒的写不会引用它）
    const SWAP_UNIT = 'wp-e2e-swap';
    const existing = await api(page, masterDataContracts.unitList, { keyword: SWAP_UNIT });
    let swapId: number | null = existing.data.list.find((u: any) => u.name === SWAP_UNIT)?.id ?? null;
    try {
      if (swapId == null) {
        const created = await api(page, masterDataContracts.unitCreate, { name: SWAP_UNIT });
        expect(created.code).toBe('OK');
        swapId = created.data.id;
      }
      expect(swapId).not.toBe(unit0);

      const r = await api(page, productContracts.productUpdate, {
        id: productId,
        version: token,
        code: PRODUCT_CODE,
        name: PRODUCT_NAME,
        aliases: [],
        brandId,
        unitId: swapId,
        salePrice: '12',
      });
      expect(r.code).toBe('PRODUCT_HAS_STOCK');
      expect(r.message).toContain('单位不可修改');
    } finally {
      // 清理不放 expect：失败会掩盖上面的真正断言；批量删除对已不存在是 skipped（幂等）
      if (swapId != null) await api(page, masterDataContracts.unitBatchDelete, { ids: [swapId] });
    }

    // 拒 = 事务整体回滚：单位没变、令牌没涨（检查前 lockStockRow 的占位行也一起回滚）
    const d1 = await api(page, productContracts.productDetail, { id: productId });
    expect(d1.data.unitId).toBe(unit0);
    expect(d1.data.version).toBe(token);
  });

  test('w5 收款单：组合校验两拒 + create 记账（余额公式）→ cancel 复原', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    // 组合校验：退款（负）不可带优惠；收款与优惠至少一项非零
    const bad1 = await api(page, fundContracts.paymentCreate, {
      customerId,
      amount: '-5',
      writeOffAmount: '1',
      paymentDate: today(),
    });
    expect(bad1.code).toBe('VALIDATION_FAILED');
    const bad2 = await api(page, fundContracts.paymentCreate, {
      customerId,
      amount: '0',
      writeOffAmount: null,
      paymentDate: today(),
    });
    expect(bad2.code).toBe('VALIDATION_FAILED');

    // 锚点客户无应收 → 收 100 = 预收：余额 = 0 − 100 = -100.00（负 = 预收）
    const r = await api(page, fundContracts.paymentCreate, {
      customerId,
      amount: '100',
      writeOffAmount: null,
      paymentDate: today(),
      method: '现金',
    });
    expect(r.code).toBe('OK');
    await expect(balanceOf(page, customerId)).resolves.toBe('-100.00');
    const ledger = await api(page, fundContracts.customerLedger, { customerId });
    expect(ledger.data.received).toBe('100.00');

    const c = await api(page, fundContracts.paymentCancel, { id: r.data.id, cancelReason: 'e2e 收尾复原' });
    expect(c.code).toBe('OK');
    await expect(balanceOf(page, customerId)).resolves.toBe('0.00');
  });

  test('w6 收尾恒等式：库存 0 + 余额 0（锚点留在期初态）', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await expect(stockOf(page)).resolves.toBe('0.00');
    await expect(balanceOf(page, customerId)).resolves.toBe('0.00');
  });
});
