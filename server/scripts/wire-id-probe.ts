import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaService } from '../src/common/prisma/prisma.service.js';
import { OperationLogService } from '../src/common/logger/operation-log.service.js';
import { CustomerService } from '../src/modules/customer/customer.service.js';
import { CustomerQueryService } from '../src/modules/customer/customer-query.service.js';
import { normalizeForDup } from '@butler/api-contracts';
import { buildCustomerSearchText } from '../src/modules/customer/customer-search-text.js';
import { toDbId, toWireId } from '../src/common/utils/wire-id.js';
import type { AuthUser } from '../src/common/security/auth-context.js';

const HUGE_ID = 9223372036854775800n;
const HUGE_WIRE = '9223372036854775800';

function resolveConnectionString(): string {
  if (process.env.DATABASE_URL?.startsWith('postgresql://')) return process.env.DATABASE_URL;
  const envFile = readFileSync(join(process.cwd(), '.env'), 'utf-8');
  const line = envFile.split('\n').find((l) => l.startsWith('DATABASE_URL='));
  const url = line?.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
  if (!url?.startsWith('postgresql://')) {
    throw new Error('DATABASE_URL 未配置（process.env 或 server/.env）');
  }
  return url;
}

function check(label: string, ok: boolean, detail = '') {
  if (!ok) throw new Error(`${label}${detail ? `（${detail}）` : ''}`);
  console.log(`  ok ${label}`);
}

async function main() {
  const prisma = new PrismaService({ connectionString: resolveConnectionString(), poolMax: 4 });
  const opLog = new OperationLogService(prisma);
  const service = new CustomerService(prisma, opLog, new CustomerQueryService(prisma));
  const queryService = new CustomerQueryService(prisma);
  const name = `__probe_wireid_${Date.now()}`;

  try {
    const user = await prisma.user.findFirst({ select: { id: true, username: true } });
    if (!user) throw new Error('库里没有用户，无法写审计（先 pnpm db:seed）');
    const operator = {
      id: user.id,
      username: user.username,
      name: user.username,
      tokenVersion: 0,
    } as AuthUser;

    await prisma.customer.create({
      data: {
        id: HUGE_ID,
        name,
        nameNorm: normalizeForDup(name),
        searchText: buildCustomerSearchText({ name, contact: null, phone: null }),
        creatorId: user.id,
      },
    });

    const dto = await queryService.detail(toDbId(HUGE_WIRE));
    check('超 2^53 的 id 经 wire 字符串原样读回', dto.id === HUGE_WIRE, dto.id);
    check('响应 id 是 string', typeof dto.id === 'string');
    check('toDbId 往返精确', toDbId(dto.id) === HUGE_ID);
    check('toWireId 无损', toWireId(HUGE_ID) === HUGE_WIRE);

    const updated = await service.update(
      { id: dto.id, version: dto.version, name: `${name}_改` },
      operator,
    );
    check('按同一 string id 更新命中同一条', updated.id === HUGE_WIRE && updated.name === `${name}_改`);

    await service.delete({ id: updated.id, version: updated.version }, operator);
    const left = await prisma.customer.count({ where: { id: HUGE_ID } });
    check('按同一 string id 删除命中同一条', left === 0);
  } finally {
    await prisma.operationLog.deleteMany({ where: { targetId: HUGE_ID } }).catch(() => undefined);
    await prisma.customer.deleteMany({ where: { id: HUGE_ID } }).catch(() => undefined);
  }

  console.log('probe:wire-id PASS');
}

main().catch((err: unknown) => {
  console.error('probe:wire-id FAIL', err);
  process.exit(1);
});
