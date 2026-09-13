import { defineApi } from './define-api';
import { catalogContracts } from '@butler/api-contracts';

/** 归类目录 API：品牌/单位/分类（契约见 @butler/api-contracts catalog.ts） */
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
  categorySort: defineApi(catalogContracts.categorySort),
  categoryDelete: defineApi(catalogContracts.categoryDelete),
};
