import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { ROLE_PERMISSIONS } from '@butler/api-contracts';
import bcrypt from 'bcryptjs';

/**
 * 系统初始化 seed（backend.md）：管理员/店员两角色 + admin 账号（首登强制改密）。
 * 幂等：按 name/username upsert，可重复执行。
 *
 * 2026-10-22 审计（P0）：原来 import `../src/common/utils/crypto.js`——那是**源码 TS**，
 * 生产运行时镜像只有编译产物 dist/，`tsx prisma/seed.ts` 会报 MODULE_NOT_FOUND，
 * 系统初始化（DEPLOY 第 5 步）直接失败 = 没有管理员账号、整个系统登不进去。
 * 改为直接用 bcryptjs（与 crypto.ts 同一实现、同一 cost=10），seed 因此不再依赖 src/ 源码树。
 * 校验：下方 `bcrypt.hash(pwd, 10)` 与 passwordCrypto.hash 完全等价。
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

    // 预置常用单位 14 个（backend.md 系统初始化；幂等按名称 upsert，展示序 = id 序）
    const presetUnits = ['瓶', '箱', '个', '袋', '盒', '包', '桶', '卷', '双', '套', 'kg', 'g', 'L', 'ml'];
    for (const name of presetUnits) {
      await prisma.unit.upsert({
        where: { name },
        update: {},
        create: { name },
      });
    }

    console.log('[seed] roles + admin + 常用单位 ready (admin / admin123456, 首登须改密)');
  } finally {
    await prisma.$disconnect();
  }
}

void main();
