import type { QueryClient } from '@tanstack/vue-query';
import { defineApi } from './define-api';
import {
  productContracts,
  productImportValidateContract,
  productImportCommitContract,
} from '@butler/api-contracts';

/** 商品管理 API（契约见 @butler/api-contracts product/；品牌/单位选项在 dictionariesApi） */
export const productApi = {
  productList: defineApi(productContracts.productList),
  productSuggest: defineApi(productContracts.productSuggest),
  productPriceRefs: defineApi(productContracts.productPriceRefs),
  productDetail: defineApi(productContracts.productDetail),
  productCreate: defineApi(productContracts.productCreate),
  productUpdate: defineApi(productContracts.productUpdate),
  productDelete: defineApi(productContracts.productDelete),
  productBatchCategory: defineApi(productContracts.productBatchCategory),
  productBatchStatus: defineApi(productContracts.productBatchStatus),
  productBatchDelete: defineApi(productContracts.productBatchDelete),
  productUpdatePrice: defineApi(productContracts.productUpdatePrice),
  productPriceHistory: defineApi(productContracts.productPriceHistory),
  productImportValidate: defineApi(productImportValidateContract),
  productImportCommit: defineApi(productImportCommitContract),
};

export function invalidateProductGraph(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: ['product'] });
  void queryClient.invalidateQueries({ queryKey: ['inventory'] });
}
