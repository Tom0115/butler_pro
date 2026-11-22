import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import bcrypt from 'bcryptjs';
import { normalizeForDup } from '@butler/api-contracts';

async function main() {
  const adapter = new PrismaPg({
    connectionString:
      process.env.DATABASE_URL ??
      'postgresql://butler:butler_dev_pwd@localhost:5432/butler?schema=public',
  });
  const prisma = new PrismaClient({ adapter });

  try {

    const passwordHash = await bcrypt.hash('admin123456', 10);
    await prisma.user.upsert({
      where: { username: 'admin' },
      update: {},
      create: {
        username: 'admin',
        passwordHash,
        name: '管理员',
      },
    });

    const presetUnits = ['瓶', '箱', '个', '袋', '盒', '包', '桶', '卷', '双', '套', 'kg', 'g', 'L', 'ml'];
    for (const name of presetUnits) {
      await prisma.unit.upsert({
        where: { name },
        update: {},
        create: { name, nameNorm: normalizeForDup(name) },
      });
    }

    console.log('[seed] admin + 常用单位 ready (admin / admin123456)');
  } finally {
    await prisma.$disconnect();
  }
}

void main();
