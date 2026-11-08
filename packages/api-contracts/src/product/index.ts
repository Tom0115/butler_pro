// product 聚合（商品档案 + Excel 批量导入）：只做再导出，无逻辑；仅供包根 index 消费，包内任何文件禁止从任何 index 导入（backend.md 防循环导入）。

export * from './product.js';
export * from './import.js';
