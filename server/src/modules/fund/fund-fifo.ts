/**
 * FIFO 冲抵纯函数（REQUIREMENTS E5，9.10 钱相关设计）：
 * 往来方单据按业务日期+id 升序排队，收付款流水按时间正序逐张冲抵。
 * 现结流水（directKey 绑定单号的）优先直冲本单，不入通用队列；
 * 冲抵以单据金额为上限，多余款项留在池中（E1：多付 = 预付/负余额）。
 * 不连库不落库；调用方查询数据并持久化结果。改算法必须带测试。
 */

export interface FifoOrderInput {
  /** 单据唯一键（orderNo 或 id 字符串） */
  key: string;
  total: number;
}

export interface FifoPaymentInput {
  amount: number;
  /** 现结流水绑定的单据键：有值直冲该单，无值进通用 FIFO 队列 */
  directKey?: string | null;
}

/** 单据冲抵结果：key → 已冲抵金额（≤ total） */
export function allocateFifo(
  orders: FifoOrderInput[],
  payments: FifoPaymentInput[],
): Map<string, number> {
  const paidByKey = new Map<string, number>();
  const direct: FifoPaymentInput[] = [];
  const general: FifoPaymentInput[] = [];
  for (const p of payments) {
    if (p.directKey != null && orders.some((o) => o.key === p.directKey)) {
      direct.push(p);
    } else {
      general.push(p);
    }
  }

  // 现结直冲
  for (const p of direct) {
    const key = p.directKey!;
    paidByKey.set(key, (paidByKey.get(key) ?? 0) + p.amount);
  }

  // 通用 FIFO 分摊
  let idx = 0;
  let remain = general.length > 0 ? general[0].amount : 0;
  for (const o of orders) {
    let paid = paidByKey.get(o.key) ?? 0;
    while (paid < o.total - 1e-9 && idx < general.length) {
      const use = Math.min(remain, o.total - paid);
      paid += use;
      remain -= use;
      if (remain <= 1e-9) {
        idx += 1;
        if (idx < general.length) remain = general[idx].amount;
      }
    }
    paidByKey.set(o.key, paid);
  }
  // 冲抵以单据金额为上限（现结/通用超付部分不进单据，由余额推导为预付）
  const result = new Map<string, number>();
  for (const o of orders) {
    result.set(o.key, Math.min(paidByKey.get(o.key) ?? 0, o.total));
  }
  return result;
}

/** 收款状态派生（与单据 paid/total 对应） */
export function derivePaymentStatus(paid: number, total: number): 'unpaid' | 'partial' | 'paid' {
  return paid >= total - 1e-9 ? 'paid' : paid > 1e-9 ? 'partial' : 'unpaid';
}
