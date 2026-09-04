import { fromCents, toCents, type DecInput } from '../../common/utils/money.js';

/**
 * FIFO 冲抵纯函数（REQUIREMENTS E5，9.10 钱相关设计）：
 * 往来方单据按业务日期+id 升序排队，收付款流水按时间正序逐张冲抵。
 * 现结流水（directKey 绑定单号的）优先直冲本单，不入通用队列；
 * 冲抵以单据金额为上限，多余款项留在池中（E1：多付 = 预付/负余额）。
 *
 * 全程整数分运算（toCents 收口），无浮点 epsilon；不连库不落库，
 * 调用方查询数据并持久化结果。改算法必须带测试。
 */

export interface FifoOrderInput {
  /** 单据唯一键（orderNo 或 id 字符串） */
  key: string;
  /** 单据金额（任意 DecInput，内部归一到整数分） */
  total: DecInput;
}

export interface FifoPaymentInput {
  /** 流水金额（任意 DecInput，内部归一到整数分） */
  amount: DecInput;
  /** 现结流水绑定的单据键：有值直冲该单，无值进通用 FIFO 队列 */
  directKey?: string | null;
}

/** 单据冲抵结果：key → 已冲抵金额（元，两位小数 number，≤ total） */
export function allocateFifo(
  orders: FifoOrderInput[],
  payments: FifoPaymentInput[],
): Map<string, number> {
  const totalCentsByKey = new Map<string, number>();
  for (const o of orders) totalCentsByKey.set(o.key, toCents(o.total));

  const direct: Array<{ key: string; cents: number }> = [];
  const general: number[] = [];
  for (const p of payments) {
    const cents = toCents(p.amount);
    if (p.directKey != null && totalCentsByKey.has(p.directKey)) {
      direct.push({ key: p.directKey, cents });
    } else {
      general.push(cents);
    }
  }

  const paidCentsByKey = new Map<string, number>();

  // 现结直冲
  for (const d of direct) {
    paidCentsByKey.set(d.key, (paidCentsByKey.get(d.key) ?? 0) + d.cents);
  }

  // 通用 FIFO 分摊（整数分，比较无误差）
  let idx = 0;
  let remain = general.length > 0 ? general[0]! : 0;
  for (const o of orders) {
    const total = totalCentsByKey.get(o.key)!;
    let paid = paidCentsByKey.get(o.key) ?? 0;
    while (paid < total && idx < general.length) {
      const use = Math.min(remain, total - paid);
      paid += use;
      remain -= use;
      if (remain === 0) {
        idx += 1;
        if (idx < general.length) remain = general[idx]!;
      }
    }
    paidCentsByKey.set(o.key, paid);
  }

  // 冲抵以单据金额为上限（现结/通用超付部分不进单据，由余额推导为预付）
  const result = new Map<string, number>();
  for (const o of orders) {
    const total = totalCentsByKey.get(o.key)!;
    const paid = Math.min(paidCentsByKey.get(o.key) ?? 0, total);
    result.set(o.key, fromCents(paid).toNumber());
  }
  return result;
}

/** 收款状态派生（与单据 paid/total 对应；输入为元，内部按整数分精确比较） */
export function derivePaymentStatus(
  paid: DecInput,
  total: DecInput,
): 'unpaid' | 'partial' | 'paid' {
  const paidCents = toCents(paid);
  const totalCents = toCents(total);
  return paidCents >= totalCents ? 'paid' : paidCents > 0 ? 'partial' : 'unpaid';
}
