import type { SalesOrderDto, SalesOrderItemDto } from '@butler/api-contracts';
import { cmpMoney } from '@/utils/money';
import type { PosLine } from '../line/use-sale-lines';

/**
 * 单据工作台的既有单回填层（2026-10-08 定稿：POS 三模式——新单/复制开新单(copyFrom)/
 * 编辑(edit)，Edit.vue 随之退役）：契约明细 → 行状态的唯一转换 + 状态回填语义。
 * 纯函数 + 单次回填守卫，供 Pos.vue 消费；行状态机本体在 use-sale-lines.ts。
 */

// 行序号源：回填行需要稳定 key（ProTable 行身份）；每单回填一次，单调递增即可
let seq = 1;

/** 契约明细 → 行状态。身份字段读行快照（2026-10-06 起行创建时点定格，存量历史行
 *  回退档案值已在服务端 DTO 完成）；PosLine 可选字段语义是"未选"（undefined）而非
 *  null——自定义行/无编码经 ?? 转换 */
export function dtoToLine(it: SalesOrderItemDto): PosLine {
  return {
    key: seq++,
    productId: it.productId ?? undefined,
    name: it.productName,
    code: it.productCode ?? undefined,
    spec: it.spec,
    brand: it.brand,
    unit: it.unitName,
    listPrice: it.listPrice,
    // 档案价快照：price 是单价格下拉"零售价"行的读取位（选品写入的同一个键），
    // salePrice 随挂单往返；两个都不回填的话，编辑/复制旧单时参考行全是 0.00
    price: it.listPrice ?? undefined,
    salePrice: it.listPrice ?? undefined,
    purchasePrice: it.purchasePrice ?? undefined,
    qty: it.qty,
    unitPrice: it.unitPrice,
    discountRate: it.discountRate,
    taxRate: it.taxRate,
    remark: it.remark,
  };
}

/** 既有单 → 工作台状态包的回填语义（copy 与 edit 共用，差异仅在日期与乐观锁由调用方处理） */
export function orderBackfill(d: SalesOrderDto): {
  lines: PosLine[];
  customerId: number | null;
  discountAmount: string | null;
  remark: string;
  taxVisible: boolean;
} {
  return {
    lines: (d.items ?? []).map(dtoToLine),
    customerId: d.customerId,
    // 0.00 存档对编辑框语义 = 未优惠（null 让"优惠存在时出现"的折前小字不出现）
    discountAmount:
      d.discountAmount != null && cmpMoney(d.discountAmount, '0') > 0 ? d.discountAmount : null,
    remark: d.remark ?? '',
    // 开票列开关不变式（税率>0 ⟺ 开票模式）：回填含税单自动点亮税列，否则税率列不可见
    taxVisible: (d.items ?? []).some((i) => i.taxRate > 0),
  };
}
