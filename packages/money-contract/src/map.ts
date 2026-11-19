import type { Money, Quantity, Rate } from '@butler/money-kernel';

export function toMoneyDto(value: Money): string {
  return value.toWire();
}

export function toQuantityDto(value: Quantity): string {
  return value.toWire();
}

export function toRateDto(value: Rate): string {
  return value.toWire();
}
