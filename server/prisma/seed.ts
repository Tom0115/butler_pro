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

    await prisma.role.upsert({
      where: { name: '管理员' },
      update: { permissions: [] },
      create: { name: '管理员', permissions: [] },
    });

    await prisma.role.upsert({
      where: { name: '店员' },
      update: { permissions: [] },
      create: { name: '店员', permissions: [] },
    });

    const adminRole = await prisma.role.findUniqueOrThrow({
      where: { name: '管理员' },
    });

    const passwordHash = await bcrypt.hash('admin123456', 10);
    await prisma.user.upsert({
      where: { username: 'admin' },
      update: {},
      create: {
        username: 'admin',
        passwordHash,
        name: '管理员',
        roleId: adminRole.id,
        mustChangePassword: true,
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

    console.log('[seed] roles + admin + 常用单位 ready (admin / admin123456, 首登须改密)');
  } finally {
    await prisma.$disconnect();
  }
}

void main();
