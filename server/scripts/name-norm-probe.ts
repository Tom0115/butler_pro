import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { toCompareKey } from '@butler/api-contracts';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';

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

const CASES = [
  '正 泰',
  '正\u3000泰',
  'ＴＣＬ 电视',
  '第１２３号',
  '可乐（大瓶）',
  '可乐(大瓶)',
  ' 甲乙 ',
  '甲\u200B乙',
  'ＡＢＣ\u3000开关',
  'e\u0301clair',
  '公牛\n插座',
  '甲\u00A0乙',
  '甲\u2028乙',
  'ＡＢＣ',
  '  多   空白  ',
];

async function main() {
  const prisma = new PrismaService(resolveConnectionString(), 4);
  let bad = 0;
  try {
    for (const s of CASES) {
      const rows = await prisma.$queryRaw<Array<{ n: string }>>`SELECT butler_name_norm(${s}) AS n`;
      const sql = rows[0]!.n;
      const ts = toCompareKey(s);
      if (sql !== ts) {
        bad += 1;
        console.error(`MISMATCH ${JSON.stringify(s)} sql=${JSON.stringify(sql)} ts=${JSON.stringify(ts)}`);
      }
    }
  } finally {
    await prisma.$disconnect();
  }
  if (bad > 0) {
    console.error(`probe:name-norm FAIL — ${bad}/${CASES.length} 不一致（SQL 函数与 toCompareKey 漂移）`);
    process.exit(1);
  }
  console.log(`probe:name-norm OK — ${CASES.length} 个样例 SQL 与 toCompareKey 完全一致`);
}

void main();
