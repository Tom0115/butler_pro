import { Money, Quantity, Rate, type DecInput } from '@butler/money-kernel';

export function money(value: DecInput): Money {
  return Money.from(value);
}

export function moneyRounded(value: DecInput): Money {
  return Money.round(value);
}

export function quantity(value: DecInput): Quantity {
  return Quantity.from(value);
}

export function rate(percent: number | string): Rate {
  return Rate.percent(String(percent));
}

export function moneyWire(value: DecInput): string {
  return money(value).toWire();
}

export function quantityWire(value: DecInput): string {
  return quantity(value).toWire();
}

export function sumMoney(values: readonly DecInput[]): Money {
  return Money.sum(values.map(money));
}

export function sumQuantities(values: readonly DecInput[]): Quantity {
  return Quantity.sum(values.map(quantity));
}
