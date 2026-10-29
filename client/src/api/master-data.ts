import { defineApi } from './define-api';
import { brandContracts, masterDataContracts, unitContracts } from '@butler/api-contracts';

/** 归类目录 API：品牌/单位/分类（契约见 @butler/api-contracts master-data/）；
 *  含录商品表单的品牌联想/随手建与单位下拉（业务归属品牌/单位域） */
export const masterDataApi = {
  brandList: defineApi(masterDataContracts.brandList),
  brandCreate: defineApi(masterDataContracts.brandCreate),
  brandUpdate: defineApi(masterDataContracts.brandUpdate),
  brandDelete: defineApi(masterDataContracts.brandDelete),
  brandOptions: defineApi(brandContracts.brandOptions),
  brandEnsure: defineApi(brandContracts.brandEnsure),
  brandUsage: defineApi(masterDataContracts.brandUsage),
  brandBatchStatus: defineApi(masterDataContracts.brandBatchStatus),
  brandBatchDelete: defineApi(masterDataContracts.brandBatchDelete),
  brandMerge: defineApi(masterDataContracts.brandMerge),
  unitList: defineApi(masterDataContracts.unitList),
  unitCreate: defineApi(masterDataContracts.unitCreate),
  unitUpdate: defineApi(masterDataContracts.unitUpdate),
  unitDelete: defineApi(masterDataContracts.unitDelete),
  unitOptions: defineApi(unitContracts.unitOptions),
  unitUsage: defineApi(masterDataContracts.unitUsage),
  unitBatchStatus: defineApi(masterDataContracts.unitBatchStatus),
  unitBatchDelete: defineApi(masterDataContracts.unitBatchDelete),
  categoryTree: defineApi(masterDataContracts.categoryTree),
  categoryCreate: defineApi(masterDataContracts.categoryCreate),
  categoryUpdate: defineApi(masterDataContracts.categoryUpdate),
  categorySort: defineApi(masterDataContracts.categorySort),
  categoryDelete: defineApi(masterDataContracts.categoryDelete),
};
