import { Money } from '../types.js';

export function sumMoney(...items: Money[]): Money {
  return items.reduce<Money>((acc, item) => acc.plus(item), Money.zero());
}
