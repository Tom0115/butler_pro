import { z } from 'zod';

// 结算方式是销售/退货单共用的 wire 枚举，物理上归销售域（钱的口径在这里定义）——单一来源，避免同一个 'cash' | 'credit' 在多个文件里各写一份。

export const SETTLEMENT = {
  CASH: 'cash',
  CREDIT: 'credit',
} as const;

export type Settlement = z.infer<ReturnType<typeof settlementSchema>>;

// 结算方式（销售/退货单上的成交方式标记；默认现结）：标记是事实，可编辑纠错，不随其他单据变化；工厂函数风格对齐 moneyInputSchema（调用处 settlementSchema()）。
export const settlementSchema = () => z.enum([SETTLEMENT.CASH, SETTLEMENT.CREDIT]);

export const SETTLEMENT_NAMES: Record<Settlement, string> = {
  cash: '现结',
  credit: '赊账',
};
