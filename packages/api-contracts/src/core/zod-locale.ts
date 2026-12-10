import { z } from 'zod';

type LocaleIssue = z.core.$ZodRawIssue;

const TYPE_NAMES: Record<string, string> = {
  string: '字符串',
  number: '数字',
  int: '整数',
  bigint: '大整数',
  boolean: '布尔值',
  date: '日期',
  array: '数组',
  object: '对象',
  tuple: '数组',
  record: '对象',
  map: '映射',
  set: '集合',
  file: '文件',
  null: '空值',
  undefined: '未提供',
  symbol: '符号',
  function: '函数',
  nan: 'NaN',
  void: '空',
  never: '任何值',
  nonoptional: '非空值',
};

const FORMAT_NAMES: Record<string, string> = {
  email: '邮箱',
  url: '网址',
  uuid: 'UUID',
  datetime: '日期时间',
  date: '日期',
  time: '时间',
  duration: '时长',
  ipv4: 'IPv4 地址',
  ipv6: 'IPv6 地址',
  base64: 'base64',
  emoji: '表情符号',
  e164: '电话号码',
  credit_card: '银行卡号',
  json_string: 'JSON',
};

function parsedTypeName(v: unknown): string {
  if (v === null) return '空值';
  if (v === undefined) return '未提供';
  if (Array.isArray(v)) return '数组';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '无效日期' : '日期';
  if (v instanceof Map) return '映射';
  if (v instanceof Set) return '集合';
  switch (typeof v) {
    case 'string':
      return '字符串';
    case 'number':
      return Number.isNaN(v) ? 'NaN' : '数字';
    case 'boolean':
      return v ? '布尔值 true' : '布尔值 false';
    case 'bigint':
      return '大整数';
    case 'symbol':
      return '符号';
    case 'function':
      return '函数';
    default:
      return '对象';
  }
}

function typeName(expected: string): string {
  return TYPE_NAMES[expected] ?? expected;
}

function enumText(v: unknown): string {
  return typeof v === 'string' ? `"${v}"` : String(v);
}

function epochText(ms: number | bigint | undefined): string {
  const d = ms == null ? new Date(NaN) : new Date(Number(ms) + 8 * 3_600_000);
  return Number.isNaN(d.getTime()) ? String(ms) : d.toISOString().slice(0, 16).replace('T', ' ');
}

export const UNKNOWN_FIELD_MESSAGE = '出现未知字段';

interface BoundaryIssue {
  readonly code: 'too_big' | 'too_small';
  readonly origin?: string;
  readonly maximum?: number | bigint;
  readonly minimum?: number | bigint;
  readonly inclusive?: boolean;
  readonly exact?: boolean;
}

interface BoundarySpec {
  readonly big: readonly [string, string];
  readonly small: readonly [string, string];
  readonly unit: string;
  readonly render?: (n: number | bigint | undefined) => string;
}

const COUNT_BOUNDARY: BoundarySpec = {
  big: ['最多', '必须少于'],
  small: ['最少', '必须多于'],
  unit: ' 项',
};

const BOUNDARY: Record<string, BoundarySpec> = {
  string: { big: ['最多', '必须少于'], small: ['最少', '必须多于'], unit: ' 个字符' },
  array: COUNT_BOUNDARY,
  set: COUNT_BOUNDARY,
  map: COUNT_BOUNDARY,
  file: { big: ['最大', '必须小于'], small: ['最小', '必须大于'], unit: ' 字节' },
  date: { big: ['不能晚于', '必须早于'], small: ['不能早于', '必须晚于'], unit: '', render: epochText },
};

const RANGE_BOUNDARY: BoundarySpec = { big: ['不能大于', '必须小于'], small: ['不能小于', '必须大于'], unit: '' };

function boundaryText(issue: BoundaryIssue, side: 'big' | 'small'): string {
  const origin = String(issue.origin ?? '');
  const n = side === 'big' ? issue.maximum : issue.minimum;
  if (issue.exact) return origin === 'string' ? `长度必须为 ${n} 个字符` : `必须正好 ${n} 项`;
  const spec = BOUNDARY[origin] ?? RANGE_BOUNDARY;
  const [inclusive, exclusive] = spec[side];
  const value = spec.render ? spec.render(n) : String(n);
  return `${issue.inclusive ? inclusive : exclusive} ${value}${spec.unit}`;
}

function override(issue: LocaleIssue): string | undefined {
  switch (issue.code) {
    case 'invalid_type': {
      if (issue.input === undefined) return '缺少必填字段';
      if (issue.input === null) return '该字段不能为空';
      return `类型不正确，应为${typeName(String(issue.expected))}，实际是${parsedTypeName(issue.input)}`;
    }
    case 'invalid_value': {
      const values = issue.values;
      if (values.length === 0) return undefined;
      if (values.length === 1) return `仅允许 ${enumText(values[0])}`;
      return `仅允许以下之一：${values.map(enumText).join('、')}`;
    }
    case 'too_big':
      return boundaryText(issue, 'big');
    case 'too_small':
      return boundaryText(issue, 'small');
    case 'invalid_format': {
      const format = String(issue.format ?? '');
      if (format === 'starts_with') return `必须以 "${String(issue.prefix)}" 开头`;
      if (format === 'ends_with') return `必须以 "${String(issue.suffix)}" 结尾`;
      if (format === 'includes') return `必须包含 "${String(issue.includes)}"`;
      if (format === 'regex') return '格式不正确';
      return `${FORMAT_NAMES[format] ?? '输入'}格式不正确`;
    }
    case 'not_multiple_of':
      return `必须是 ${issue.divisor} 的倍数`;
    case 'unrecognized_keys':
      return `${UNKNOWN_FIELD_MESSAGE}：${issue.keys.join('、')}`;
    case 'invalid_union':
      return '输入格式不正确';
    case 'invalid_element':
      return issue.origin === 'map' ? '映射中存在无效值' : '集合中存在无效值';
    case 'invalid_key':
      return issue.origin === 'map' ? '映射的键不合法' : '对象的键不合法';
    default:
      return undefined;
  }
}

const zhCNFallback = z.locales.zhCN().localeError;

z.config({
  localeError: (issue) => override(issue) ?? zhCNFallback(issue),
});

export const ZOD_LOCALE = 'zh-CN' as const;
