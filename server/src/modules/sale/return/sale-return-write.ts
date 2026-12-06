import { Prisma } from '../../../generated/prisma-client/client.js';
import { LOG_MODULES, type LogAction } from '@butler/api-contracts';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { OperationLogService } from '../../system/operation-log.service.js';

export async function logSaleReturnAction(
  opLog: OperationLogService,
  operator: AuthUser,
  tx: Prisma.TransactionClient,
  action: LogAction,
  returnOrderId: bigint,
  returnNo: string,
  detail: Record<string, unknown>,
): Promise<void> {
  await opLog.log({
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.SALE,
    action,
    targetId: returnOrderId,
    targetDesc: `退货单 ${returnNo}`,
    detail,
  }, { tx });
}
