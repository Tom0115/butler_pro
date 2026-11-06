// 幂等「超时 → 租约 → 同键重试」整链探针（2026-11-03）：在真 HTTP 上把生产里最难复现的那条路径走一遍。
//
// 为什么要有它：`probe:idempotency` 是直接造表状态验 SQL 的，它证明不了三件事——
//   1. 45s 超时的请求确实会留下 pending 占位（超时只停止等待，不取消已执行的业务）；
//   2. 租约内的同键重试确实被挡成「处理中」，而不是又跑一遍业务；
//   3. 租约到期后，同键「内容变了」重试确实被拒（不会多建一条），同键「内容没变」才允许重跑。
//
// 做法：起一个真 Nest 应用（dist 产物，含 AppModule 的全部守卫/拦截器/过滤器），额外挂一个
// 只存在于本探针的慢端点 `/api/__probe/slow-create`：它先 sleep 50s（跨过 45s 超时上界），
// 再调**真实的 ProductService.create** 建档——于是「响应没回来但单已经建了」被真实复现。
//
// 时序（t0 = 首次请求发出）：
//   t=0    POST 键 K + 内容 P  → 45s 超时（HTTP 200 + SYSTEM.REQUEST_TIMEOUT），行停 pending
//   t≈51s  业务已提交：库里恰有 1 条 P，幂等行仍 pending（响应从未回填）
//   t≈52s  同键 K + 同内容 P  → 挡成 in-flight，商品数不变
//   t≈185s 同键 K + 改内容 P' → 拒成 content-changed，库里没有 P'
//   t≈186s 同键 K + 原内容 P  → 回收重跑 → 撞 dup_key（是 P 自己），仍然只有 1 条
//
// 用法：pnpm --filter @butler/server probe:idempotency-timeout（需要 dev 数据库；约 3 分钟）
// 注意：本探针必须 import dist/（Nest 的构造注入靠 emitDecoratorMetadata，tsx 不产出），
// 所以脚本里带 nest build。跑完会删掉自己造的商品与幂等行。
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Body, Controller, Module, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
import { ProductCreateSchema, ERR, USER_STATUS } from '@butler/api-contracts';
import { AppModule } from '../dist/app.module.js';
import { PrismaService } from '../dist/modules/prisma/prisma.service.js';
import { ProductService } from '../dist/modules/product/item/product.service.js';
import type { JwtUserPayload } from '../dist/modules/auth/auth.decorators.js';
import { Idempotent } from '../dist/common/idempotency/idempotency.decorator.js';
import { runWithoutIdempotency } from '../dist/common/idempotency/idempotency.complete.js';

// 慢业务的睡眠时长：必须大于 TimeoutInterceptor 的 45s（否则请求正常返回，测不到超时路径）
const SLOW_MS = 50_000;
// 租约（PENDING_LEASE_SECONDS = REQUEST_TIMEOUT_MS*4/1000 = 180s）之后再动手回收
const LEASE_TAIL_MS = 5_000;
const HEADER = 'x-idempotency-key';
const NAME = '__probe:timeout:慢建档';
const NAME_CHANGED = '__probe:timeout:慢建档（改过内容）';

// 探针专用：让 /api/__probe/slow-create 拿到应用与操作者（不靠构造注入——tsx 不产出 design:paramtypes）
let appRef: NestExpressApplication | null = null;
let operatorRef: JwtUserPayload | null = null;
let unitIdRef = 0;
// 只有第一次调用才慢：后续重试要快，否则断言 3/4 又得各等 50s
let firstCall = true;

interface SlowBody {
  name: string;
  unitId: number;
  salePrice: string;
}

// 慢端点：sleep 跨过超时上界后再建档 = 生产里「请求超时、业务其实成功了」的最真实形态。
// 装饰器在这里是「手动调用」而不是语法（2026-11-03）：tsx/esbuild 不开 experimentalDecorators，
// 源码里写 @Controller/@Post 连编译都过不去；而 Nest 只是读元数据，函数式调用等价。
class SlowController {
  async slow(body: SlowBody): Promise<unknown> {
    if (firstCall) {
      firstCall = false;
      await new Promise((r) => setTimeout(r, SLOW_MS));
    }
    if (!appRef || !operatorRef) throw new Error('探针应用未就绪');
    const parsed = ProductCreateSchema.parse({
      name: body.name,
      unitId: body.unitId,
      salePrice: body.salePrice,
    });
    const product = appRef.get(ProductService);
    // 关键：本探针要验的是「回填只能等拦截器」的遗留路径（业务已提交、响应没回来 → 行停在 pending）。
    // 商品域 2026-11-06 起在业务事务内回填 completed，直接调 create 会让这条路径消失（50s 后回填成功，
    // 同键重试变成回放而不是「处理中」）。所以这里显式在无幂等上下文里执行业务，等价于「未接事务内回填」的端点。
    return runWithoutIdempotency(() => product.create(parsed, operatorRef, '127.0.0.1'));
  }
}
// 等价于 @Controller('__probe') + @Post('slow-create') + @Body() + @Idempotent()
const slowDesc = Object.getOwnPropertyDescriptor(SlowController.prototype, 'slow');
Controller('__probe')(SlowController);
if (slowDesc) Post('slow-create')(SlowController.prototype, 'slow', slowDesc);
Body()(SlowController.prototype, 'slow', 0);
if (slowDesc) Idempotent()(SlowController.prototype, 'slow', slowDesc);

class ProbeModule {}
Module({ imports: [AppModule], controllers: [SlowController] })(ProbeModule);

const results: Array<{ ok: boolean; label: string }> = [];
function check(ok: boolean, label: string): void {
  results.push({ ok, label });
  console.log(`  ${ok ? '✓' : '✗'} ${label}`);
}

async function post(
  url: string,
  body: unknown,
  key: string,
  token: string,
): Promise<{ status: number; body: any; ms: number }> {
  const at = Date.now();
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [HEADER]: key, authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json(), ms: Date.now() - at };
}

async function main() {
  const app = await NestFactory.create<NestExpressApplication>(ProbeModule, {
    logger: ['error'],
    bodyParser: false,
  });
  appRef = app;
  app.useBodyParser('json', { limit: '1mb' });
  app.setGlobalPrefix('api');
  await app.init();
  await app.listen(0);
  const address = app.getHttpServer().address();
  if (!address || typeof address === 'string') throw new Error('监听随机端口失败');
  const base = `http://127.0.0.1:${address.port}/api`;

  const prisma = app.get(PrismaService);
  const jwt = app.get(JwtService);
  const key = randomUUID();
  const KEY = key;

  try {
    const user = await prisma.user.findUnique({
      where: { username: process.env.PROBE_USERNAME ?? 'admin' },
      select: { id: true, username: true, name: true, tokenVersion: true, status: true },
    });
    if (!user) throw new Error('探针需要 admin 账号（可用 PROBE_USERNAME 覆盖）');
    if (user.status !== USER_STATUS.ENABLED) throw new Error('账号状态不是启用');
    operatorRef = {
      sub: String(user.id),
      username: user.username,
      name: user.name,
      tokenVersion: user.tokenVersion,
    };
    const token = await jwt.signAsync(operatorRef);

    const unit = await prisma.unit.findFirst({
      where: { status: 'enabled' },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    if (!unit) throw new Error('库里没有启用中的单位，无法建档');
    unitIdRef = Number(unit.id);

    const P: SlowBody = { name: NAME, unitId: unitIdRef, salePrice: '1.00' };
    const P2: SlowBody = { name: NAME_CHANGED, unitId: unitIdRef, salePrice: '1.00' };
    const url = `${base}/__probe/slow-create`;
    const t0 = Date.now();

    console.log('① 首次提交：业务要 50s，服务端 45s 就超时（超时不取消已执行的业务）');
    const r1 = await post(url, P, KEY, token);
    check(r1.status === 200, `超时也走业务码协议（HTTP ${r1.status}）`);
    check(
      r1.body.code === ERR.SYSTEM.REQUEST_TIMEOUT,
      `首次请求返回 REQUEST_TIMEOUT（实际 ${r1.body.code}）`,
    );
    check(r1.ms >= 44_000 && r1.ms < 49_000, `在 45s 上界被掐断（实测 ${r1.ms}ms）`);

    // 等业务自己跑完（sleep 50s + 建档）：这正是「响应丢了但单建了」的那个窗口
    let row = null;
    for (let i = 0; i < 40; i++) {
      row = await prisma.idempotencyKey.findFirst({
        where: { key: KEY },
        select: { status: true, response: true, scope: true, requestHash: true },
      });
      if (row) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    check(row != null, '幂等占位行已写入');
    check(row?.status === 'pending', `超时后仍停在 pending（实际 ${row?.status}）`);
    check(row?.response == null, '响应从未回填（这就是「不知道成没成」的来源）');
    check(/^[0-9a-f]{64}$/.test(row?.requestHash ?? ''), '占位行带内容指纹（request_hash）');

    let product = null;
    for (let i = 0; i < 40; i++) {
      product = await prisma.product.findFirst({
        where: { name: NAME },
        select: { id: true, code: true },
      });
      if (product) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    check(product != null, '业务最终还是提交了（商品已建）——正是要防止「再建一条」的场景');
    const createdId = product?.id;

    console.log('② 租约内（未过期）同键同内容重试 → 必须挡成「处理中」，不能再跑一遍业务');
    const r2 = await post(url, P, KEY, token);
    check(r2.body.code === ERR.SYSTEM.DATA_CONFLICT, `业务码是 DATA_CONFLICT（实际 ${r2.body.code}）`);
    check(r2.body.details?.idempotency === 'in-flight', 'details 指出是 in-flight（机器可读）');
    check(/请勿重复提交/.test(r2.body.message ?? ''), '文案明确「别重复提交」');
    check(
      (await prisma.product.count({ where: { name: NAME } })) === 1,
      '重试没有建出第二条（仍 1 条）',
    );

    console.log(`③ 等到租约到期（t≈${Math.round((Date.now() - t0) / 1000)}s）后，同键「改内容」重试 → 必须拒绝`);
    const waitMs = t0 + 180_000 + LEASE_TAIL_MS - Date.now();
    if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
    const r3 = await post(url, P2, KEY, token);
    check(r3.body.code === ERR.SYSTEM.DATA_CONFLICT, `改内容被拒（实际 ${r3.body.code}）`);
    check(r3.body.details?.idempotency === 'content-changed', 'details 指出是 content-changed');
    check(/先在列表核对/.test(r3.body.message ?? ''), '文案让用户先去核对结果');
    check(
      (await prisma.product.count({ where: { name: NAME_CHANGED } })) === 0,
      '改过内容的那条没有被建出来（租约回收不回收「内容已变」的占位）',
    );

    console.log('④ 同键「原内容」重试 → 允许回收重跑，但 dup_key 会挡住重复建档');
    const r4 = await post(url, P, KEY, token);
    check(r4.body.code === ERR.PRODUCT.NAME_DUPLICATED, `撞 dup_key（实际 ${r4.body.code}）`);
    check(
      (await prisma.product.count({ where: { name: NAME } })) === 1,
      '仍然是 1 条（重跑没建出第二条）',
    );
    check(
      (await prisma.idempotencyKey.count({ where: { key: KEY } })) === 0,
      '业务失败后占位已释放（不留 pending 钉住这个键）',
    );

    const failed = results.filter((r) => !r.ok);
    if (failed.length > 0) {
      console.error(`\nprobe:idempotency-timeout FAIL — ${failed.length} 条断言不成立`);
      process.exitCode = 1;
      return;
    }
    console.log(
      '\nprobe:idempotency-timeout PASS — 45s 超时留 pending / 租约内挡重复 / 租约后改内容被拒 / 原内容回收撞 dup_key 一条不多 全部成立',
    );
  } finally {
    // 只清自己造的数据（用户约束：破坏性操作只碰本次会话新建的临时数据）
    await prisma.product.deleteMany({ where: { name: { startsWith: '__probe:timeout:' } } });
    await prisma.idempotencyKey.deleteMany({ where: { key: KEY } });
    await app.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
