
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';

import 'reflect-metadata';
import * as contracts from '@butler/api-contracts';
import { USER_STATUS } from '@butler/api-contracts';
import type { z } from 'zod';

type AppModuleCtor = new (...args: never[]) => unknown;

interface ProbeUser {
  id: bigint;
  username: string;
  name: string;
  tokenVersion: number;
  status: string;
}

type PrismaServiceShape = {
  user: {
    findUnique(args: {
      where: { username: string };
      select: Record<string, boolean>;
    }): Promise<ProbeUser | null>;
  };
};

type PrismaServiceCtor = new (...args: never[]) => PrismaServiceShape;

const { AppModule } = require('../dist/app.module.js') as { AppModule: AppModuleCtor };
const { PrismaService } = require('../dist/modules/prisma/prisma.service.js') as {
  PrismaService: PrismaServiceCtor;
};

const BODY_LIMIT = '2mb';

const REQUEST_TIMEOUT_MS = 20_000;

const MIN_PROBED = 62;
const MIN_ENDPOINTS = 65;

const MIN_NESTED = 4;

const EMPTY_BODY_ALLOWED: Readonly<Record<string, string>> = {
  'inventoryContracts.stockWarningCount': '库存预警计数无筛选入参（首页待办），body 声明为 z.object({})',
  'categoryContracts.categoryTree': '分类树无入参（2026-10-30 移除 keyword），body 声明为 z.object({})',
  'brandContracts.brandOptions': '品牌下拉恒全量（停用前端灰显、关键字本地 filter，2026-11-25 移除 keyword/includeDisabled/selectedIds），body 声明为 z.object({})',
};
const MAX_WHITELIST = 10;

const ENGLISH_RE =
  /Too big|Too small|Invalid |Unrecognized|expected|received|must be|characters|elements|multiple of|one of/i;
const CJK_RE = /[\u4e00-\u9fa5]/;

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

function messageTextOnly(message: string): string {
  return message
    .split('；')
    .map((segment) => segment.replace(/^[^：:]*[：:]\s*/, ''))
    .join('；');
}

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

    const adminName = process.env.PROBE_USERNAME ?? 'admin';
    const user = await prisma.user.findUnique({
      where: { username: adminName },
      select: { id: true, username: true, name: true, tokenVersion: true, status: true },
    });
    if (!user) throw new Error(`探针需要账号 ${adminName}（可用 PROBE_USERNAME 覆盖），库中不存在`);
    if (user.status !== USER_STATUS.ENABLED) throw new Error(`账号 ${adminName} 状态不是启用`);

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
