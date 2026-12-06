// 固定种子线性同余随机源：属性测试可复现
export function makeRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

// 两位小数金额文本转 BigInt 整数分（独立于 decimal.js 的精确表示）
export function cents(text: string): bigint {
  const negative = text.startsWith('-');
  const [whole, frac = ''] = (negative ? text.slice(1) : text).split('.');
  const value = BigInt(whole!) * 100n + BigInt(frac.padEnd(2, '0').slice(0, 2));
  return negative ? -value : value;
}

// BigInt 整数分转 canonical 两位金额文本
export function centsText(value: bigint): string {
  const abs = value < 0n ? -value : value;
  const text = `${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
  return value < 0n ? `-${text}` : text;
}

// 精确有理数 half-up：num/den 四舍五入到整数（临界点远离零），作对拍的独立基准
export function roundHalfUpDiv(num: bigint, den: bigint): bigint {
  const negative = num < 0n;
  const n = negative ? -num : num;
  const quotient = n / den;
  const remainder = n % den;
  const rounded = remainder * 2n >= den ? quotient + 1n : quotient;
  return negative ? -rounded : rounded;
}
