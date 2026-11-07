import { Prisma } from '../../generated/prisma-client/client.js';
import { REQUEST_TIMEOUT_MS } from '../interceptors/timeout.interceptor.js';





export const PENDING_LEASE_SECONDS = Math.ceil((REQUEST_TIMEOUT_MS * 4) / 1000);


export function pendingOccupancySql(
  key: string,
  scope: string,
  requestHash: string,
): Prisma.Sql {
  return Prisma.sql`
    INSERT INTO idempotency_keys (key, scope, request_hash, status)
    VALUES (${key}, ${scope}, ${requestHash}, 'pending')
    ON CONFLICT (scope, key) DO NOTHING
    RETURNING key
  `;
}




export function reclaimStalePendingSql(
  key: string,
  scope: string,
  requestHash: string,
): Prisma.Sql {
  return Prisma.sql`
    UPDATE idempotency_keys
       SET status = 'pending', response = NULL, request_hash = ${requestHash}, created_at = now()
     WHERE scope = ${scope} AND key = ${key}
       AND status = 'pending'
       AND created_at < now() - make_interval(secs => ${PENDING_LEASE_SECONDS})
       AND (request_hash IS NULL OR request_hash = ${requestHash})
  `;
}
