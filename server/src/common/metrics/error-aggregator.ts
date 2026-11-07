
import { createHash } from 'node:crypto';
import type { PrismaService } from '../../modules/prisma/prisma.service.js';
import { logger } from '../logger/index.js';


const DEDUPE_WINDOW_MS = 30_000;

export interface CapturedError {

  name: string;
  message: string;
  stack?: string;

  route: string;
  method?: string;
  status?: number;
  requestId?: string;

  extra?: Record<string, unknown>;
}


export function fingerprintOf(e: CapturedError): string {
  const frames = (e.stack ?? '')
    .split('\n')
    .slice(1)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('at '))
    .filter((l) => !l.includes('node_modules') && !l.includes('node:internal'));
  const firstFrame = frames[0] ?? 'no-frame';

  const fnMatch = firstFrame.match(/at\s+(?:([\w$.]+)\s+)?\(?([^():]+)/);
  const fn = fnMatch?.[1] ?? 'anonymous';
  const file = (fnMatch?.[2] ?? 'unknown').split(/[\\/]/).pop() ?? 'unknown';
  const raw = `${e.name}|${fn}@${file}|${e.route}`;

  return createHash('sha256').update(raw).digest('hex').slice(0, 16);
}


const lastWriteAt = new Map<string, number>();


const MAX_FINGERPRINTS = 500;


const AGGREGATE_RETENTION_DAYS = 90;

const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
let lastPruneAt = 0;

function rememberFingerprint(fingerprint: string, now: number): void {
  lastWriteAt.set(fingerprint, now);
  if (lastWriteAt.size <= MAX_FINGERPRINTS) return;
  const overflow = lastWriteAt.size - MAX_FINGERPRINTS;

  let removed = 0;
  for (const k of lastWriteAt.keys()) {
    lastWriteAt.delete(k);
    if (++removed >= overflow) break;
  }
}

export class ErrorAggregator {
  constructor(private readonly prisma: PrismaService | null) {}


  async capture(e: CapturedError): Promise<void> {
    if (!this.prisma) return;
    const fingerprint = fingerprintOf(e);
    const now = Date.now();
    const last = lastWriteAt.get(fingerprint);
    if (last != null && now - last < DEDUPE_WINDOW_MS) return;
    rememberFingerprint(fingerprint, now);


    if (now - lastPruneAt >= PRUNE_INTERVAL_MS) {
      lastPruneAt = now;
      void this.prisma
        .$executeRaw`DELETE FROM error_aggregates WHERE last_seen_at < now() - ${`${AGGREGATE_RETENTION_DAYS} days`}::interval`
        .catch((err: unknown) => {
          logger.warn('错误聚合过期清理失败（不影响业务）', {
            err: err instanceof Error ? err.message : String(err),
          });
        });
    }

    const sample = JSON.stringify({
      message: e.message,
      stack: e.stack?.split('\n').slice(0, 12).join('\n'),
      method: e.method ?? null,
      route: e.route,
      status: e.status ?? null,
      requestId: e.requestId ?? null,
      extra: e.extra ?? null,
      at: new Date(now).toISOString(),
    });

    try {
      await this.prisma.$executeRaw`
        INSERT INTO error_aggregates (fingerprint, name, message, route, count, first_seen_at, last_seen_at, last_sample)
        VALUES (${fingerprint}, ${e.name}, ${e.message.slice(0, 500)}, ${e.route}, 1, now(), now(), ${sample}::jsonb)
        ON CONFLICT (fingerprint) DO UPDATE SET
          count = error_aggregates.count + 1,
          last_seen_at = now(),
          last_sample = ${sample}::jsonb,
          message = ${e.message.slice(0, 500)}
      `;
    } catch (err) {
      logger.warn('错误聚合写入失败（不影响业务）', {
        fingerprint,
        err: err instanceof Error ? err.message : String(err),
      });
    }
  }


  async top(limit = 20): Promise<
    Array<{
      fingerprint: string;
      name: string;
      message: string;
      route: string;
      count: bigint;
      firstSeenAt: Date;
      lastSeenAt: Date;
    }>
  > {
    if (!this.prisma) return [];
    return this.prisma.$queryRaw`
      SELECT fingerprint, name, message, route, count, first_seen_at AS "firstSeenAt", last_seen_at AS "lastSeenAt"
      FROM error_aggregates
      ORDER BY last_seen_at DESC
      LIMIT ${limit}
    `;
  }
}
