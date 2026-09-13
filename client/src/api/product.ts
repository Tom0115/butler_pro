import { defineApi } from './define-api';
import { productContracts, productImportContract } from '@butler/api-contracts';

/** 商品管理 API（契约见 @butler/api-contracts product.ts） */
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
  brandOptions: defineApi(productContracts.brandOptions),
  brandEnsure: defineApi(productContracts.brandEnsure),
  unitOptions: defineApi(productContracts.unitOptions),
  productImport: defineApi(productImportContract),
};
