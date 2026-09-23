import { defineApi } from './define-api';
import { brandContracts, catalogContracts, unitContracts } from '@butler/api-contracts';

/** 归类目录 API：品牌/单位/分类（契约见 @butler/api-contracts catalog/）；
 *  含录商品表单的品牌联想/随手建与单位下拉（业务归属品牌/单位域） */
export const catalogApi = {
  brandList: defineApi(catalogContracts.brandList),
  brandCreate: defineApi(catalogContracts.brandCreate),
  brandUpdate: defineApi(catalogContracts.brandUpdate),
  brandDelete: defineApi(catalogContracts.brandDelete),
  brandOptions: defineApi(brandContracts.brandOptions),
  brandEnsure: defineApi(brandContracts.brandEnsure),
  unitList: defineApi(catalogContracts.unitList),
  unitCreate: defineApi(catalogContracts.unitCreate),
  unitUpdate: defineApi(catalogContracts.unitUpdate),
  unitDelete: defineApi(catalogContracts.unitDelete),
  unitOptions: defineApi(unitContracts.unitOptions),
  categoryTree: defineApi(catalogContracts.categoryTree),
  categoryCreate: defineApi(catalogContracts.categoryCreate),
  categoryUpdate: defineApi(catalogContracts.categoryUpdate),
  categorySort: defineApi(catalogContracts.categorySort),
  categoryDelete: defineApi(catalogContracts.categoryDelete),
};
