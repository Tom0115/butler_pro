import { defineApi } from './define-api';
import { brandContracts, dictionariesContracts, unitContracts } from '@butler/api-contracts';

/** 归类目录 API：品牌/单位/分类（契约见 @butler/api-contracts dictionaries/）；
 *  含录商品表单的品牌联想/随手建与单位下拉（业务归属品牌/单位域） */
export const dictionariesApi = {
  brandList: defineApi(dictionariesContracts.brandList),
  brandCreate: defineApi(dictionariesContracts.brandCreate),
  brandUpdate: defineApi(dictionariesContracts.brandUpdate),
  brandDelete: defineApi(dictionariesContracts.brandDelete),
  brandOptions: defineApi(brandContracts.brandOptions),
  brandDetail: defineApi(brandContracts.brandDetail),
  brandBatchStatus: defineApi(dictionariesContracts.brandBatchStatus),
  brandBatchDelete: defineApi(dictionariesContracts.brandBatchDelete),
  unitList: defineApi(dictionariesContracts.unitList),
  unitCreate: defineApi(dictionariesContracts.unitCreate),
  unitUpdate: defineApi(dictionariesContracts.unitUpdate),
  unitDelete: defineApi(dictionariesContracts.unitDelete),
  unitOptions: defineApi(unitContracts.unitOptions),
  unitDetail: defineApi(unitContracts.unitDetail),
  unitBatchStatus: defineApi(dictionariesContracts.unitBatchStatus),
  unitBatchDelete: defineApi(dictionariesContracts.unitBatchDelete),
  categoryTree: defineApi(dictionariesContracts.categoryTree),
  categoryCreate: defineApi(dictionariesContracts.categoryCreate),
  categoryUpdate: defineApi(dictionariesContracts.categoryUpdate),
  categoryDelete: defineApi(dictionariesContracts.categoryDelete),
};
