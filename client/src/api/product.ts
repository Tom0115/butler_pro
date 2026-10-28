import { defineApi } from './define-api';
import { productContracts, productImportContract } from '@butler/api-contracts';

/** 商品管理 API（契约见 @butler/api-contracts product/；品牌/单位选项在 masterDataApi） */
export const productApi = {
  productList: defineApi(productContracts.productList),
  productNextCode: defineApi(productContracts.productNextCode),
  productDuplicateCheck: defineApi(productContracts.productDuplicateCheck),
  productDetail: defineApi(productContracts.productDetail),
  productCreate: defineApi(productContracts.productCreate),
  productUpdate: defineApi(productContracts.productUpdate),
  productDelete: defineApi(productContracts.productDelete),
  productBatchCategory: defineApi(productContracts.productBatchCategory),
  productBatchStatus: defineApi(productContracts.productBatchStatus),
  productBatchDelete: defineApi(productContracts.productBatchDelete),
  productUpdatePrice: defineApi(productContracts.productUpdatePrice),
  productPriceHistory: defineApi(productContracts.productPriceHistory),
  productSaleAvg: defineApi(productContracts.productSaleAvg),
  productImport: defineApi(productImportContract),
};
