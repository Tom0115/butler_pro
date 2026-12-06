import { test, expect } from '@playwright/test';
import { SALE_ITEM_KIND, salesContracts, saleReturnContracts } from '@butler/api-contracts';
import { api } from '../helpers/api';

const MISSING_ID = '9007199254740990';
const today = () => new Date().toISOString().slice(0, 10);

test.describe('商品不存在统一错误码护栏', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
  });

  test('销售 create/update：PRODUCT_NOT_FOUND + missingProductIds', async ({ page }) => {
    const created = await api(page, salesContracts.salesCreate, {
      saleDate: today(),
      items: [{ kind: SALE_ITEM_KIND.STANDARD, productId: MISSING_ID, qty: '1', preDiscountUnitPrice: '1.00', finalUnitPrice: '1.00' }],
    });
    expect(created.code).toBe('PRODUCT_NOT_FOUND');
    expect(created.details).toEqual({ missingProductIds: [MISSING_ID] });

    const updated = await api(page, salesContracts.salesUpdate, {
      id: '999999999',
      expectedVersion: 0,
      saleDate: today(),
      items: [{ kind: SALE_ITEM_KIND.STANDARD, productId: MISSING_ID, qty: '1', preDiscountUnitPrice: '1.00', finalUnitPrice: '1.00' }],
    });
    // 单头不存在优先于商品缺失（4526636e 起 SALE_ORDER_NOT_FOUND 前置），missingProductIds 只在单头可寻址时报
    expect(updated.code).toBe('SALE_ORDER_NOT_FOUND');
  });

  test('退货 create/update：PRODUCT_NOT_FOUND + missingProductIds', async ({ page }) => {
    const created = await api(page, saleReturnContracts.saleReturnCreate, {
      returnDate: today(),
      items: [{ kind: SALE_ITEM_KIND.STANDARD, productId: MISSING_ID, qty: '1', preDiscountUnitPrice: '1.00', finalUnitPrice: '1.00' }],
    });
    expect(created.code).toBe('PRODUCT_NOT_FOUND');
    expect(created.details).toEqual({ missingProductIds: [MISSING_ID] });

    const updated = await api(page, saleReturnContracts.saleReturnUpdate, {
      id: '999999999',
      expectedVersion: 0,
      returnDate: today(),
      items: [{ kind: SALE_ITEM_KIND.STANDARD, productId: MISSING_ID, qty: '1', preDiscountUnitPrice: '1.00', finalUnitPrice: '1.00' }],
    });
    // 单头不存在优先于商品缺失（4526636e 起 SALE_RETURN_NOT_FOUND 前置），missingProductIds 只在单头可寻址时报
    expect(updated.code).toBe('SALE_RETURN_NOT_FOUND');
  });

});
