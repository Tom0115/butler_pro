import type Decimal from 'decimal.js';
import { add, dec, invoiceReference, moneyText, sub, type DecInput } from '../../common/utils/money.js';
import { logger } from '../../common/logger/index.js';

/**
 * 销售报表聚合（纯函数，2026-10-22 审计重写）。
 *
 * ## 为什么重写
 * 旧实现用 `SUM(total_amount − tax_total)` 当销售额，product 维度用 `SUM(i.amount)`。
 * `tax_total` 是**折前**税额快照（Σ行税额），而 `total_amount` 是**折后**净额——
 * 整单优惠一出现两者不同基：
 *   100 + 13% 税、优惠 10 → 应收 103；
 *     报表旧口径 net = 103 − 13 = 90.00（税额 13.00）
 *     开票参考（invoiceReference）net = 91.15 + tax 11.85
 * 同一张单两个"销售额"，且 100% 优惠（赠送）时报表算出 −13.00 → 负数被
 * `moneyDtoSchema` 拒绝 → 整张报表在前端 zod parse 失败（页面不可用）。
 *
 * ## 新口径
 * 与详情页 `invoiceSummary` **同一个函数**（`invoiceReference`：优惠按行价税占比最大余数
 * 法摊到行、行内倒挤），保证「报表 = 开票参考 = 详情页」，一分不差。
 * 无优惠单是它的退化情形：此时 net = Σ行金额、tax = Σ行税额，SQL 直接聚合即可
 * （`discount_amount = 0 ⇒ total − tax ≡ Σamount`，逐分精确）。
 *
 * ## 维度与计数
 * - day / customer：单据级聚合，`orderCount` = 单数。
 * - product：明细级聚合，`orderCount` = **含该商品的不同单数**（不是明细行数——旧实现
 *   用 COUNT(*) 把行数当单数）；`custom lines`（product_id 空）按名称快照参与，不再被
 *   INNER JOIN products 静默丢弃（旧实现实测 4.00 元凭空消失）。
 *
 * ## 排序
 * 金额排序一律用 Decimal 比较，**绝不按 ::text 别名排序**（旧实现 `ORDER BY total DESC`
 * 在 text 上是字典序：9.00 排在 100.00 前面，实测）。
 */

export type SalesGroupBy = 'day' | 'product' | 'customer';

/** 无优惠单的 SQL 聚合行（金额为 canonical 文本或 Decimal 文本） */
export interface SalesReportPlainRow {
  k: string;
  cnt: number;
  net: string;
  tax: string;
}

/** 优惠单逐行贡献（product 维度按行归集；day/customer 维度整单归到同一 key） */
export interface SalesReportContribution {
  key: string;
  net: DecInput;
  tax: DecInput;
  /** 用于按维度统计「单数」（同一单多行只算一单） */
  orderId: string;
}

interface Bucket {
  net: Decimal;
  tax: Decimal;
  orderIds: Set<string>;
  /** 无优惠单的 SQL 已是单数计数，直接累加（与 orderIds 不重叠：一单要么有优惠要么没有） */
  plainCount: number;
}

/**
 * 归集 + 排序 + 序列化。
 * @param plain 无优惠单的 SQL 聚合行
 * @param contributions 有优惠单的逐行贡献（已按维度算好 key）
 * @param groupBy 维度（决定排序规则：day 按日期升序，其余按销售额降序）
 */
export function buildSalesReport(
  plain: readonly SalesReportPlainRow[],
  contributions: readonly SalesReportContribution[],
  groupBy: SalesGroupBy,
): Array<{ key: string; orderCount: number; salesAmount: string; taxAmount: string }> {
  const buckets = new Map<string, Bucket>();
  const bucketOf = (key: string): Bucket => {
    let b = buckets.get(key);
    if (!b) {
      b = { net: dec('0'), tax: dec('0'), orderIds: new Set(), plainCount: 0 };
      buckets.set(key, b);
    }
    return b;
  };

  for (const r of plain) {
    const b = bucketOf(r.k);
    // add() 每步带值域护栏；报表合计超 decimal(12,2) 属数据异常，直接 fail-fast 比静默截断好
    b.net = add(b.net, r.net);
    b.tax = add(b.tax, r.tax);
    b.plainCount += r.cnt;
  }

  for (const c of contributions) {
    const b = bucketOf(c.key);
    b.net = add(b.net, c.net);
    b.tax = add(b.tax, c.tax);
    b.orderIds.add(c.orderId);
  }

  const rows = [...buckets.entries()].map(([key, b]) => {
    // 负值只可能来自脏数据（行金额为负）；报表是展示面，钳到 0 并留 warn 供排查，
    // 不让一条坏行把整页打死（真正的拦截在对账 SQL + 写入路径）。
    if (b.net.isNegative()) {
      logger.warn(`销售报表净额为负（疑似脏数据）：key=${key} net=${b.net.toFixed(2)}`);
    }
    if (b.tax.isNegative()) {
      logger.warn(`销售报表税额为负（疑似脏数据）：key=${key} tax=${b.tax.toFixed(2)}`);
    }
    return {
      key,
      orderCount: b.plainCount + b.orderIds.size,
      salesAmount: moneyText(b.net.isNegative() ? '0' : b.net),
      taxAmount: moneyText(b.tax.isNegative() ? '0' : b.tax),
      _net: b.net,
    };
  });

  // day 维度按日期升序（ISO 日期字典序 = 时间序，安全）；其余按销售额数值降序，同额按 key 升序稳定
  rows.sort((a, b) =>
    groupBy === 'day'
      ? a.key.localeCompare(b.key)
      : b._net.cmp(a._net) !== 0
        ? b._net.cmp(a._net)
        : a.key.localeCompare(b.key),
  );

  return rows.map(({ _net, ...row }) => row);
}

/**
 * 单张优惠单 → 逐行贡献。
 * 直接用 `invoiceReference`（与详情页 invoiceSummary 同源），line 顺序与 items 一致。
 */
export function contributionsOfDiscountedOrder(args: {
  orderId: string;
  /** day/customer 维度的分组键；product 维度传 null（按行归集） */
  orderKey: string | null;
  items: ReadonlyArray<{ amount: DecInput; taxAmount: DecInput; taxRate: number; productKey: string }>;
  discount: DecInput;
}): SalesReportContribution[] {
  const ref = invoiceReference(
    args.items.map((i) => ({ amount: i.amount, taxAmount: i.taxAmount, taxRate: i.taxRate })),
    args.discount,
  );
  return args.items.map((item, idx) => {
    const line = ref.lines[idx]!;
    return {
      key: args.orderKey ?? item.productKey,
      net: line.net,
      tax: line.tax,
      orderId: args.orderId,
    };
  });
}

/** 供服务层断言用的恒等式：净额 + 税额 ≡ 应收（报表内部自检，测试与探针复用） */
export function netPlusTaxEquals(net: DecInput, tax: DecInput, receivable: DecInput): boolean {
  return sub(add(net, tax), receivable).isZero();
}
