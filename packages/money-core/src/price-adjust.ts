import Decimal from 'decimal.js';
import { MAX_MONEY_2 } from './constants.js';
import { dec, moneyText } from './engine.js';

// 批量改价（REQUIREMENTS 3.1）：三模式 + 取整纯计算——前端示例与服务端预览/落库同源调用，
// 保证"预览即结果"。基价为空（进货价未设置）的场景由调用方决定跳过，本函数只收非空现价。

export type PriceAdjustMode = 'set' | 'offset' | 'percent';
export type PriceAdjustSign = '+' | '-';

// 结果抹零（零售口径）：none = 保留两位（默认）；jiao = half-up 至角；yuan = half-up 至元
export type PriceRounding = 'none' | 'jiao' | 'yuan';

export interface PriceAdjust {
  mode: PriceAdjustMode;
  /** offset/percent 的方向；set 无符号语义（value 即绝对价） */
  sign: PriceAdjustSign;
  /** set = 统一新价 / offset = 调整金额 / percent = 百分数（"5" = 5%），均为正数文本 */
  value: string;
  /** 结果取整：先按模式计算再抹零（"涨价 5% 后抹角"），缺省不取整 */
  rounding?: PriceRounding;
}

const MAX_PRICE = dec(MAX_MONEY_2);

/**
 * 单品改价计算：ROUND_HALF_UP 两位小数（round2 为内核唯一取整点；
 * 结果超出 decimal(12,2) 上限时 moneyText 值域护栏抛 MoneyError，由调用方按违规项处理）。
 * 结果合法性（> 0 且 ≤ 上限）由 isValidPriceText 另判——批量场景需先收集全部违规项再整批拒绝。
 */
export function adjustPrice(currentPrice: string, adjust: PriceAdjust): string {
  const cur = dec(currentPrice);
  const val = dec(adjust.value);
  let next;
  if (adjust.mode === 'set') {
    next = val;
  } else if (adjust.mode === 'offset') {
    next = adjust.sign === '+' ? cur.plus(val) : cur.minus(val);
  } else {
    const pct = val.div(dec('100'));
    next = adjust.sign === '+' ? cur.times(pct.plus(1)) : cur.times(dec('1').minus(pct));
  }
  const dp = adjust.rounding === 'jiao' ? 1 : adjust.rounding === 'yuan' ? 0 : 2;
  return moneyText(next.toDecimalPlaces(dp, Decimal.ROUND_HALF_UP));
}

/** 改价结果合法性：canonical 两位小数、大于 0、不超过金额列宽上限 */
export function isValidPriceText(v: string): boolean {
  try {
    const d = dec(v);
    return d.gt(0) && !d.gt(MAX_PRICE);
  } catch {
    return false;
  }
}
