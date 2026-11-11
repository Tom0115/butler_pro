export const TEXT_LIMITS = {
  categoryName: 50,
  productCode: 32,
  productName: 100,
  spec: 50,
  brandName: 50,
  unitName: 50,
} as const;

export type TextLimitKey = keyof typeof TEXT_LIMITS;
