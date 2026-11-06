import type { Prisma } from '../../generated/prisma-client/client.js';
import {
  applyStatementBudget,
  businessTxOptions,
  type TransactionRunner,
} from '../db/statement-budget.js';
import { guardDb, type DbGuardMap } from '../prisma/guard-db.js';

// 写命令的「事务形状」（docs/conventions/crud.md 九段第 5 段）。
//
// 这里只封三件不可变的事，顺序与业务无关：
//   1. guardDb 包住整段——P2002/P2025/P2003 与排队超时在同一个出口翻译成 BizException，不漏成 500
//   2. businessTxOptions()——交互事务的 timeout 跟着请求预算走，不被 Prisma 默认的 5s 先判死
//   3. applyStatementBudget(tx)——把剩余预算下推成 PG 的 statement_timeout，按同一只钟刹车
//
// 故意不做 BaseCrudService / 泛型模板方法：真正容易错的是九段的顺序（预读在事务内、审计在写后、
// 回填在提交前），一旦藏进基类就读不出来、静态门禁也验不了业务语义。积木在这里，顺序留在每个方法体里。
export type WriteTxOptions = DbGuardMap & { context: string };

export interface WriteTxConfig {
  // 覆盖事务参数：分类的结构写要把 lock_timeout(5s) 计入 timeout，否则 P2028 会抢在 55P03 前面
  txOptions?: { maxWait: number; timeout: number };
}

export async function withWriteTx<T>(
  db: TransactionRunner,
  on: WriteTxOptions,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  config?: WriteTxConfig,
): Promise<T> {
  return guardDb(
    () =>
      db.$transaction(async (tx) => {
        await applyStatementBudget(tx);
        return work(tx);
      }, config?.txOptions ?? businessTxOptions()),
    on,
  );
}
