import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { PageQuerySchema, PageResultSchema } from '../core/pagination.js';
import { quantityDtoSchema } from '../core/money-field.js';
import { searchKeyword } from '../core/text-field.js';
import { idField, nullableIdField, optionalIdField } from '../core/number-field.js';
import { inventoryBizTypeSchema } from './biz-types.js';

// ---------------- 出入库流水 / 库存预警 ----------------

export const InventoryRecordDtoSchema = z.object({
  id: idField(),
  productCode: z.string(),
  productName: z.string(),
  spec: z.string().nullable(), // 规格型号（商品档案现读；名称/规格平权，独立列）
  changeQty: quantityDtoSchema(), // 负 = 出库/退货方向
  afterQty: quantityDtoSchema(),
  bizType: inventoryBizTypeSchema,
  bizTypeName: z.string(),
  /** 来源单据 id（多态引用：按 bizType 分派到对应单据详情路由；期初/调整无单据为空） */
  bizId: nullableIdField(),
  /** 来源单据号（销售出库/冲正 = 销售单号；退货 = 退货单号；盘点 = 盘点单号；期初/调整无单据为空） */
  orderNo: z.string().nullable(),
  /** 客户（仅销售出库/退货/冲正；散客/其他类型为空） */
  customerName: z.string().nullable(),
  remark: z.string().nullable(),
  operatorName: z.string().nullable(),
  createdAt: z.string(),
});

export type InventoryRecordDto = z.infer<typeof InventoryRecordDtoSchema>;

export const InventoryRecordListQuerySchema = PageQuerySchema.extend({
  productId: optionalIdField(),
  bizType: inventoryBizTypeSchema.optional(),
  keyword: searchKeyword(), // 商品名/编码
});
export type InventoryRecordListQuery = z.infer<typeof InventoryRecordListQuerySchema>;

// ---------------- 端点 ----------------

export const recordContracts = {
    /** 出入库流水（只读，A1 可追溯） */
    recordList: defineEndpoint('POST', '/inventory/records/list', {
      body: InventoryRecordListQuerySchema,
      response: PageResultSchema(InventoryRecordDtoSchema),
    }),
};
