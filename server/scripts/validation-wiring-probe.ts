/**
 * 校验接线探针（2026-10-27）：验证"契约里的 schema 真的接在 HTTP 路径上"。
 *
 * 背景：契约包已有 93 个单测锁 schema 的**行为**（词条、全仓扫描、不抛错），但它们
 * 证明不了这份 schema 被任何一个 controller 用上了——中间隔着 `@Body(new
 * ZodValidationPipe(X))` 的漏写、路由前缀写错、barrel 导出顺序被打乱。这一层此前
 * 只靠人读代码，e2e 里 VALIDATION_FAILED 一共只出现 3 次。
 *
 * 做法：从契约枚举全部 POST 端点 → 给每个端点造一个"契约必然拒绝"的 body → 真发
 * HTTP 请求 → 断言**拒绝的形状**而不是"被拒了"。
 *
 * 安全性（关键设计）：候选 body 在发送前**先过一遍 schema.safeParse**，只有确认
 * 它在该字段上产生 issue 才会被发出。因此接线正确时请求根本到不了服务层；接线缺失
 * （正是本探针要抓的 bug）时最坏是一次带非法参数的调用，落 500 或 DATA_NOT_FOUND，
 * 同样红。
 *
 * 五条断言：
 *   1. HTTP 200——校验失败走业务码协议（api.md 铁律 2），不是 400/500
 *   2. code === VALIDATION_FAILED——不是 SYSTEM_ERROR / DATA_NOT_FOUND
 *   3. message 是中文且不含 zod 英文原文（跨进程自检：词条配置没生效会漏英文）
 *   4. details 是 [{field,message}]，且错误挂在**被投毒的字段**上（不是随便哪个字段）
 *   5. 覆盖端点数 ≥ 阈值——枚举逻辑坏掉时不能"零用例通过"
 *
 * 白名单：确实允许空 body 的端点（如看板 `z.object({}).optional()`）无法投毒，
 * 必须显式登记并写理由；每条白名单本身也要过"schema 接受 {}"的自检，防止它腐化
 * 成"测不过就加进去"。
 *
 * 用法：pnpm --filter @butler/server probe:validation（需要 dev 数据库；
 * 应用在本进程内启动并监听随机端口，不依赖 dev server 是否在跑）
 *
 * 注意：本探针**必须 import dist/ 的编译产物**，不能 import src/。
 * Nest 的依赖注入靠 tsc 的 `emitDecoratorMetadata` 产出 `design:paramtypes`，
 * 而 tsx/esbuild 只降级装饰器语法、不写元数据 → 构造注入全部拿到 undefined
 * （实测：JwtAuthGuard 里 Reflector 为 undefined，抛 getAllAndOverride 报错）。
 * 其它探针不启动 Nest 容器，所以 tsx 直跑没问题；本探针是唯一例外，
 * 因此 package.json 里的 probe:validation 会先 nest build。
 */
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
// 必须在 NestFactory.create 之前加载：DI 元数据读的是 reflect-metadata 的 polyfill
import 'reflect-metadata';
import * as contracts from '@butler/api-contracts';
import { USER_STATUS } from '@butler/api-contracts';
import type { z } from 'zod';
import { AppModule } from '../dist/app.module.js';
import { PrismaService } from '../dist/modules/prisma/prisma.service.js';

// 请求体上限只需覆盖投毒 body（几百字节），与 main.ts 的 2MB 无关
const BODY_LIMIT = '2mb';
// 单请求兜底：正常校验失败是毫秒级，超过说明请求真的进了业务层（按失败处理）
const REQUEST_TIMEOUT_MS = 20_000;
// 覆盖阈值：契约里 POST+body 的端点当前 90 个，留 5 个余量防误报
const MIN_PROBED = 85;
const MIN_ENDPOINTS = 88;
// 带明细数组的端点（销售/进货/退货/盘点/调整）当前 9 个，留 1 个余量
const MIN_NESTED = 8;

// 确实允许空 body 的端点（无法投毒，逐条写理由）
const EMPTY_BODY_ALLOWED: Readonly<Record<string, string>> = {
  'reportContracts.dashboard': '看板无筛选入参，body 声明为 z.object({}).optional()',
  'categoryContracts.categoryTree': '分类树无入参（2026-10-30 移除 keyword），body 声明为 z.object({})',
};
const MAX_WHITELIST = 10;

// zod 英文原文特征（与 schema-sweep.test.ts 同口径；命中即说明词条没生效）
const ENGLISH_RE =
  /Too big|Too small|Invalid |Unrecognized|expected|received|must be|characters|elements|multiple of|one of/i;
const CJK_RE = /[\u4e00-\u9fa5]/;

/** 投毒值：常见标量的"错类型"。逐个尝试，命中第一个能触发字段级错误的即用 */
const POISONS: readonly unknown[] = [
  12345,
  'POISON_STR',
  true,
  {},
  [],
  null,
  [12345],
  { poison: 1 },
  -1,
  1.5,
];

interface EndpointLike {
  method: string;
  path: string;
  bodySchema?: unknown;
}

interface ZodDefLike {
  type: string;
  shape?: Record<string, unknown>;
  innerType?: unknown;
  in?: unknown;
}

/** 剥掉 optional/nullable/default/pipe 等包装，取对象字段表；非对象返回 null */
function objectShape(schema: unknown): Record<string, unknown> | null {
  let cur = schema as { _zod?: { def?: ZodDefLike } } | undefined;
  for (let i = 0; i < 12; i++) {
    const def = cur?._zod?.def;
    if (!def) return null;
    if (def.type === 'object' && def.shape) return def.shape;
    const next = def.type === 'pipe' ? def.in : def.innerType;
    if (!next) return null;
    cur = next as typeof cur;
  }
  return null;
}

/** 枚举契约里全部 POST + 带 body 的端点（新增分组自动纳入，无需改本文件）。
 * 按 method+path 去重：masterDataContracts 是 brand/unit/category 三组的展开合并，
 * 不dedupe 会把同一端点探两遍（数字虚高，且白名单键名不再唯一）。 */
function collectEndpoints(): Array<{ key: string; endpoint: EndpointLike }> {
  const out: Array<{ key: string; endpoint: EndpointLike }> = [];
  const seen = new Set<string>();
  for (const [groupName, group] of Object.entries(contracts)) {
    if (!/Contracts$/.test(groupName)) continue;
    if (!group || typeof group !== 'object') continue;
    for (const [name, ep] of Object.entries(group as Record<string, EndpointLike>)) {
      if (ep?.method !== 'POST' || !ep.bodySchema) continue;
      const sig = `${ep.method} ${ep.path}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      out.push({ key: `${groupName}.${name}`, endpoint: ep });
    }
  }
  return out;
}

/** 找一个"契约必然拒绝且错误挂在该字段上"的 body；找不到返回 null（需进白名单） */
function findPoisonBody(schema: z.ZodType): { body: Record<string, unknown>; field: string } | null {
  const shape = objectShape(schema);
  if (!shape) return null;
  for (const field of Object.keys(shape)) {
    for (const poison of POISONS) {
      const body = { [field]: poison };
      const parsed = schema.safeParse(body);
      if (!parsed.success && parsed.error.issues.some((issue) => issue.path[0] === field)) {
        return { body, field };
      }
    }
  }
  return null;
}

/** 数组元素的对象字段表（用于验证嵌套路径 items.0.qty）；非数组/非对象数组返回 null */
function arrayElementShape(schema: unknown): Record<string, unknown> | null {
  let cur = schema as { _zod?: { def?: ZodDefLike & { element?: unknown } } } | undefined;
  for (let i = 0; i < 12; i++) {
    const def = cur?._zod?.def;
    if (!def) return null;
    if (def.type === 'array' && def.element) return objectShape(def.element);
    const next = def.type === 'pipe' ? def.in : def.innerType;
    if (!next) return null;
    cur = next as typeof cur;
  }
  return null;
}

/**
 * 嵌套明细的投毒：明细行的字段错误必须带 **下标的点路径**（`items.0.qty`）。
 * 前端 Pos 的格子标红按 `items.N.xxx` 解析（见 client/src/api/zod-error.test.ts
 * 「数组下标进 field 路径」），若服务端把 path 拍平成 `qty`，红框会落到整行甚至不亮
 * —— 这是"校验接线正确但字段定位失效"的独立故障，必须单独断言。
 */
function findNestedPoison(
  schema: z.ZodType,
): { body: Record<string, unknown>; arrayField: string; pathPrefix: string } | null {
  const shape = objectShape(schema);
  if (!shape) return null;
  for (const arrayField of Object.keys(shape)) {
    const elementShape = arrayElementShape(shape[arrayField]);
    if (!elementShape) continue;
    for (const sub of Object.keys(elementShape)) {
      for (const poison of POISONS) {
        const body = { [arrayField]: [{ [sub]: poison }] };
        const parsed = schema.safeParse(body);
        if (!parsed.success) {
          const prefix = `${arrayField}.0.${sub}`;
          if (parsed.error.issues.some((issue) => issue.path.join('.') === prefix)) {
            return { body, arrayField, pathPrefix: prefix };
          }
        }
      }
    }
  }
  return null;
}

interface PostResult {
  status: number;
  payload: Record<string, unknown>;
}

async function post(base: string, path: string, body: unknown, token: string): Promise<PostResult> {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  return { status: res.status, payload: (await res.json()) as Record<string, unknown> };
}

/**
 * 去掉 `字段名: ` 前缀后再判英文。
 * 必须剥前缀：字段名本身可能是英文（expectedVersion / productId / qty），
 * 而 `expectedVersion` 里就含英文特征词 expected —— 直接正则会把正确的中文消息
 * 判成"词条没生效"（实测踩过：5 个 Update 端点全被误报）。
 */
function messageTextOnly(message: string): string {
  return message
    .split('；')
    .map((segment) => segment.replace(/^[^：:]*[：:]\s*/, ''))
    .join('；');
}

/** 校验响应形状；返回失败原因（null = 通过）。
 * `expectedPath` 是"投毒位置的点路径"：顶层投毒是字段名（`remark`），嵌套投毒是
 * `items.0.qty`。命中判据是 **details 里存在形如该路径或其子路径的 field** ——
 * 不是"随便哪个字段报错就行"，否则跨字段 refine（如 minStock ≤ maxStock）会让
 * 一个接线错误的端点在另一个字段上碰巧报错而蒙混过关。 */
function inspect(result: PostResult, expectedPath: string): string | null {
  const { status, payload } = result;
  if (status !== 200) return `HTTP ${status}（业务校验失败应为 200 + 业务码）`;
  if (payload.code !== 'VALIDATION_FAILED') return `code=${String(payload.code)}（应为 VALIDATION_FAILED）`;
  const message = typeof payload.message === 'string' ? payload.message : '';
  if (!CJK_RE.test(message)) return `message 不是中文：${message}`;
  const textOnly = messageTextOnly(message);
  if (ENGLISH_RE.test(textOnly)) return `message 含 zod 英文原文：${message}`;
  if (payload.data !== null) return 'data 应为 null（校验失败无数据）';
  const details = payload.details;
  if (!Array.isArray(details) || details.length === 0) return 'details 缺失或为空数组';
  for (const d of details) {
    const item = d as { field?: unknown; message?: unknown };
    if (typeof item.field !== 'string' || typeof item.message !== 'string') {
      return `details 元素形状不符：${JSON.stringify(d)}`;
    }
  }
  const fields = details.map((d) => (d as { field: string }).field);
  const hit = fields.some((f) => f === expectedPath || f.startsWith(`${expectedPath}.`));
  if (!hit) {
    return `错误没挂在投毒位置 ${expectedPath} 上，实际 details=${JSON.stringify(fields)}`;
  }
  return null;
}

async function main() {
  const endpoints = collectEndpoints();
  if (endpoints.length < MIN_ENDPOINTS) {
    throw new Error(
      `契约枚举只拿到 ${endpoints.length} 个 POST 端点（应 ≥ ${MIN_ENDPOINTS}）——枚举逻辑已失效，拒绝以零用例形式"通过"`,
    );
  }
  if (Object.keys(EMPTY_BODY_ALLOWED).length > MAX_WHITELIST) {
    throw new Error(`白名单 ${Object.keys(EMPTY_BODY_ALLOWED).length} 条超过上限 ${MAX_WHITELIST}，请复核是否在滥用豁免`);
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error'],
    bodyParser: false,
  });
  app.useBodyParser('json', { limit: BODY_LIMIT });
  app.setGlobalPrefix('api');
  await app.init();
  await app.listen(0);
  const address = app.getHttpServer().address();
  if (!address || typeof address === 'string') throw new Error('监听随机端口失败');
  const base = `http://127.0.0.1:${address.port}/api`;

  const prisma = app.get(PrismaService);
  const jwt = app.get(JwtService);

  try {
    // 用真实账号签 token（不走登录接口：绕开限流与弱口令强制改密，探针只关心校验层）
    const adminName = process.env.PROBE_USERNAME ?? 'admin';
    const user = await prisma.user.findUnique({
      where: { username: adminName },
      select: { id: true, username: true, name: true, tokenVersion: true, status: true },
    });
    if (!user) throw new Error(`探针需要账号 ${adminName}（可用 PROBE_USERNAME 覆盖），库中不存在`);
    if (user.status !== USER_STATUS.ENABLED) throw new Error(`账号 ${adminName} 状态不是启用`);

    // JwtPayloadSchema 要求 sub 是字符串（与 auth.service 签发时一致）
    const token = await jwt.signAsync({
      sub: String(user.id),
      username: user.username,
      name: user.name,
      tokenVersion: user.tokenVersion,
    });

    let probed = 0;
    let nestedProbed = 0;
    const failures: string[] = [];
    const whitelisted: string[] = [];

    for (const { key, endpoint } of endpoints) {
      const reason = EMPTY_BODY_ALLOWED[key];
      if (reason !== undefined) {
        const schema = endpoint.bodySchema as z.ZodType;
        if (!schema.safeParse({}).success) {
          failures.push(`${key}: 白名单声称允许空 body，但 schema 实际拒绝 {} —— 条目已过期`);
        }
        whitelisted.push(key);
        continue;
      }

      const schema = endpoint.bodySchema as z.ZodType;
      const poison = findPoisonBody(schema);
      if (!poison) {
        failures.push(`${key}: 造不出被契约拒绝的 body，若确实允许空 body 请登记进白名单并写理由`);
        continue;
      }

      const result = await post(base, endpoint.path, poison.body, token);
      const problem = inspect(result, poison.field);
      if (problem) {
        failures.push(`${key} ${endpoint.path} [投毒 ${poison.field}]: ${problem}`);
      }
      probed++;

      // 第二轮：带明细数组的端点再验一次"嵌套路径不被拍平"
      const nested = findNestedPoison(schema);
      if (nested) {
        const nestedResult = await post(base, endpoint.path, nested.body, token);
        const nestedProblem = inspect(nestedResult, nested.pathPrefix);
        if (nestedProblem) {
          failures.push(
            `${key} ${endpoint.path} [投毒 ${nested.pathPrefix}]: 明细错误路径未保留下标 —— ${nestedProblem}`,
          );
        }
        nestedProbed++;
      }
    }

    if (probed < MIN_PROBED) {
      failures.push(`实际探测 ${probed} 个端点，低于阈值 ${MIN_PROBED}`);
    }
    if (nestedProbed < MIN_NESTED) {
      failures.push(`实际探测 ${nestedProbed} 个带明细数组的端点，低于阈值 ${MIN_NESTED}`);
    }
    if (failures.length > 0) {
      for (const f of failures) console.error(`  FAIL ${f}`);
      console.error(
        `probe:validation FAIL — ${failures.length} 个端点未通过（探测 ${probed}，白名单 ${whitelisted.length}）`,
      );
      process.exit(1);
    }

    console.log(`  白名单（${whitelisted.length}）：${whitelisted.join('、')}`);
    console.log(
      `probe:validation PASS — ${probed} 个 POST 端点全部返回 200 + VALIDATION_FAILED，中文文案、details 字段定位、data:null 均成立；
  其中 ${nestedProbed} 个带明细数组的端点另行验证了 items.N.field 下标路径不被拍平`,
    );
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error('probe:validation FAIL —', err instanceof Error ? err.message : err);
  process.exit(1);
});
