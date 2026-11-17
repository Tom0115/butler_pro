import { test, expect } from '@playwright/test';
import { salesContracts, saleReturnContracts, purchaseContracts } from '@butler/api-contracts';
import { api } from '../helpers/api';

const MISSING_ID = 9007199254740990;
const UUID = '00000000-0000-4000-8000-000000000001';
const today = () => new Date().toISOString().slice(0, 10);

test.describe('商品不存在统一错误码护栏', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
  });

  test('销售 create/update：PRODUCT_NOT_FOUND + missingProductIds', async ({ page }) => {
    const created = await api(page, salesContracts.salesCreate, {
      idempotencyKey: UUID,
      saleDate: today(),
      items: [{ productId: MISSING_ID, qty: '1', finalUnitPrice: '1.00' }],
    });
    expect(created.code).toBe('PRODUCT_NOT_FOUND');
    expect(created.details).toEqual({ missingProductIds: [MISSING_ID] });

    const updated = await api(page, salesContracts.salesUpdate, {
      id: 999999999,
      expectedVersion: 0,
      saleDate: today(),
      items: [{ productId: MISSING_ID, qty: '1', finalUnitPrice: '1.00' }],
    });
    expect(updated.code).toBe('PRODUCT_NOT_FOUND');
    expect(updated.details).toEqual({ missingProductIds: [MISSING_ID] });
  });

  test('退货 create/update：PRODUCT_NOT_FOUND + missingProductIds', async ({ page }) => {
    const created = await api(page, saleReturnContracts.saleReturnCreate, {
      idempotencyKey: UUID,
      returnDate: today(),
      items: [{ productId: MISSING_ID, qty: '1', finalUnitPrice: '1.00' }],
    });
    expect(created.code).toBe('PRODUCT_NOT_FOUND');
    expect(created.details).toEqual({ missingProductIds: [MISSING_ID] });

    const updated = await api(page, saleReturnContracts.saleReturnUpdate, {
      id: 999999999,
      expectedVersion: 0,
      returnDate: today(),
      items: [{ productId: MISSING_ID, qty: '1', finalUnitPrice: '1.00' }],
    });
    expect(updated.code).toBe('PRODUCT_NOT_FOUND');
    expect(updated.details).toEqual({ missingProductIds: [MISSING_ID] });
  });

  test('进货 create/update：PRODUCT_NOT_FOUND + missingProductIds', async ({ page }) => {
    const created = await api(page, purchaseContracts.purchaseCreate, {
      idempotencyKey: UUID,
      purchaseDate: today(),
      items: [{ productId: MISSING_ID, qty: '1', purchaseUnitPrice: '1.00' }],
    });
    expect(created.code).toBe('PRODUCT_NOT_FOUND');
    expect(created.details).toEqual({ missingProductIds: [MISSING_ID] });

    const updated = await api(page, purchaseContracts.purchaseUpdate, {
      id: 999999999,
      expectedVersion: 0,
      purchaseDate: today(),
      items: [{ productId: MISSING_ID, qty: '1', purchaseUnitPrice: '1.00' }],
    });
    expect(updated.code).toBe('PRODUCT_NOT_FOUND');
    expect(updated.details).toEqual({ missingProductIds: [MISSING_ID] });
  });
});
