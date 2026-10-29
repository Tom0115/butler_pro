import { z } from 'zod';

// 结算方式是销售/退货/收款三域共用的 wire 枚举，物理上归资金域（钱的口径在这里定义），
// 销售域从这里取——单一来源，避免同一个 'cash' | 'credit' 在三个文件里各写一份。

export const SETTLEMENT = {
  CASH: 'cash',
  CREDIT: 'credit',
} as const;

export type Settlement = z.infer<ReturnType<typeof settlementSchema>>;

/** 结算方式（销售/退货单上的成交方式标记；默认现结。标记是事实，可编辑纠错，
 *  但不随收款自动变化——收款在客户往来账冲抵，与单据解耦）。工厂函数风格
 *  对齐 moneySchema（调用处 settlementSchema()） */
export const settlementSchema = () => z.enum([SETTLEMENT.CASH, SETTLEMENT.CREDIT]);

export const SETTLEMENT_NAMES: Record<Settlement, string> = {
  cash: '现结',
  credit: '赊账',
};
