import { http } from './client';
import { catalogContracts, partnerContracts, productContracts, productImportContract } from '@butler/api-contracts';
import type { z } from 'zod';
import type { Endpoint, InferBody, InferResponse } from '@butler/api-contracts';

/** 按契约生成"前端校验 → POST → 运行时解析"的类型化调用（与 api/system 同模式） */
export function defineApi<B extends z.ZodType | undefined, R extends z.ZodType | undefined>(
  endpoint: Endpoint<B, R>,
): (body?: InferBody<Endpoint<B, R>>) => Promise<InferResponse<Endpoint<B, R>>> {
  return async (body) => {
    const parsed = endpoint.bodySchema ? endpoint.bodySchema.parse(body) : undefined;
    const data = await http.post<never, unknown>(endpoint.path, parsed ?? {});
    return (endpoint.responseSchema?.parse(data) ?? data) as InferResponse<Endpoint<B, R>>;
  };
}

export const catalogApi = {
  brandList: defineApi(catalogContracts.brandList),
  brandCreate: defineApi(catalogContracts.brandCreate),
  brandUpdate: defineApi(catalogContracts.brandUpdate),
  brandDelete: defineApi(catalogContracts.brandDelete),
  unitList: defineApi(catalogContracts.unitList),
  unitCreate: defineApi(catalogContracts.unitCreate),
  unitUpdate: defineApi(catalogContracts.unitUpdate),
  unitDelete: defineApi(catalogContracts.unitDelete),
  categoryTree: defineApi(catalogContracts.categoryTree),
  categoryCreate: defineApi(catalogContracts.categoryCreate),
  categoryUpdate: defineApi(catalogContracts.categoryUpdate),
  categoryDelete: defineApi(catalogContracts.categoryDelete),
};

/** 商品管理 API（契约见 @butler/api-contracts product.ts） */
export const productApi = {
  productList: defineApi(productContracts.productList),
  productNextCode: defineApi(productContracts.productNextCode),
  productDuplicateCheck: defineApi(productContracts.productDuplicateCheck),
  productDetail: defineApi(productContracts.productDetail),
  productCreate: defineApi(productContracts.productCreate),
  productUpdate: defineApi(productContracts.productUpdate),
  productDelete: defineApi(productContracts.productDelete),
  brandOptions: defineApi(productContracts.brandOptions),
  brandEnsure: defineApi(productContracts.brandEnsure),
  unitOptions: defineApi(productContracts.unitOptions),
  productImport: defineApi(productImportContract),
};

/** 供应商/客户 API（契约见 @butler/api-contracts partner.ts） */
export const partnerApi = {
  supplierList: defineApi(partnerContracts.supplierList),
  supplierCreate: defineApi(partnerContracts.supplierCreate),
  supplierUpdate: defineApi(partnerContracts.supplierUpdate),
  supplierDelete: defineApi(partnerContracts.supplierDelete),
  customerList: defineApi(partnerContracts.customerList),
  customerCreate: defineApi(partnerContracts.customerCreate),
  customerUpdate: defineApi(partnerContracts.customerUpdate),
  customerDelete: defineApi(partnerContracts.customerDelete),
};
