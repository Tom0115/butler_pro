/**
 * 人民币大写金额转换（送货单打印用，M4）。
 * 规则（票据填写规范）：0-9 → 零壹贰叁肆伍陆柒捌玖；单位 拾佰仟/万/亿；
 * 中间零合并为一个；组间零（万/亿组全零或组前导零）补一个"零"；
 * 角后无分加"整"；金额两位小数（backend.md 口径）。
 * 例：1234.56 → 壹仟贰佰叁拾肆元伍角陆分；100 → 壹佰元整；10000001 → 壹仟万零壹元整；
 *     0.5 → 零元伍角整；0.05 → 零元零伍分。
 * 输入（backend.md string 模式）：canonical 文本（wire 格式）或 number（展示终点），
 * 内部经 Decimal 归一两位后按字符串位取角/分，杜绝浮点取模。
 */

import Decimal from 'decimal.js';

const DIGITS = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
const UNITS = ['', '拾', '佰', '仟'];
const GROUP_UNITS = ['', '万', '亿', '兆'];

/** 单组（1~4 位数字串）转大写：处理组内中间零；前导零与全零由调用方处理 */
function groupCapital(group: string): { text: string; allZero: boolean; leadingZero: boolean } {
  let text = '';
  let pending = false;
  for (let i = 0; i < group.length; i++) {
    const d = Number(group[i]);
    const unit = UNITS[group.length - 1 - i];
    if (d === 0) {
      pending = true;
      continue;
    }
    if (pending && text !== '') text += '零';
    pending = false;
    text += DIGITS[d] + unit;
  }
  return { text, allZero: text === '', leadingZero: group[0] === '0' && text !== '' };
}

/** 整数部分（≥1，无前导零）转大写 */
function intToCapital(num: string): string {
  const groups: string[] = [];
  for (let end = num.length; end > 0; end -= 4) {
    groups.unshift(num.slice(Math.max(0, end - 4), end));
  }
  let result = '';
  let pendingZero = false; // 上组全零
  for (let g = 0; g < groups.length; g++) {
    const unit = GROUP_UNITS[groups.length - 1 - g] ?? '';
    const { text, allZero, leadingZero } = groupCapital(groups[g]);
    if (allZero) {
      if (result !== '') pendingZero = true;
      continue;
    }
    if (result !== '' && (pendingZero || leadingZero)) result += '零';
    pendingZero = false;
    result += text + unit;
  }
  return result || '零';
}

/** 金额 → 人民币大写（元）。输入两位小数；负数加"负"前缀。 */
export function toCapitalAmount(amount: string | number): string {
  const d = new Decimal(typeof amount === 'number' ? amount.toString() : amount).toDecimalPlaces(
    2,
    Decimal.ROUND_HALF_UP,
  );
  const negative = d.isNegative();
  const fixed = d.abs().toFixed(2); // canonical 两位文本，如 "1234.56"
  const [intPart, frac] = fixed.split('.');
  const jiao = Number(frac[0]);
  const fen = Number(frac[1]);

  let result = intToCapital(intPart) + '元';
  if (jiao === 0 && fen === 0) {
    result += '整';
  } else {
    if (jiao === 0 && fen > 0) result += '零';
    if (jiao > 0) result += DIGITS[jiao] + '角';
    if (fen > 0) result += DIGITS[fen] + '分';
    else result += '整'; // 有角无分
  }
  return (negative ? '负' : '') + result;
}
