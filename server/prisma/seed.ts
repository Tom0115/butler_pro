import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { passwordCrypto } from '../src/common/utils/crypto.js';
import { ROLE_PERMISSIONS } from '@butler/api-contracts';

/**
 * 系统初始化 seed（backend.md）：管理员/店员两角色 + admin 账号（首登强制改密）。
 * 幂等：按 name/username upsert，可重复执行。
 */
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
      update: { permissions: ROLE_PERMISSIONS.admin },
      create: { name: '管理员', permissions: ROLE_PERMISSIONS.admin },
    });

    await prisma.role.upsert({
      where: { name: '店员' },
      update: { permissions: ROLE_PERMISSIONS.staff },
      create: { name: '店员', permissions: ROLE_PERMISSIONS.staff },
    });

    const adminRole = await prisma.role.findUniqueOrThrow({
      where: { name: '管理员' },
    });

    const passwordHash = await passwordCrypto.hash('admin123456');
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

    // 预置常用单位 14 个（backend.md 系统初始化；幂等按名称 upsert）
    const presetUnits = ['瓶', '箱', '个', '袋', '盒', '包', '桶', '卷', '双', '套', 'kg', 'g', 'L', 'ml'];
    for (let i = 0; i < presetUnits.length; i++) {
      const name = presetUnits[i]!;
      await prisma.unit.upsert({
        where: { name },
        update: {},
        create: { name, sortOrder: i + 1 },
      });
    }

    console.log('[seed] roles + admin + 常用单位 ready (admin / admin123456, 首登须改密)');
  } finally {
    await prisma.$disconnect();
  }
}

void main();
