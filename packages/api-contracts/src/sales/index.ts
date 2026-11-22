// 销售域聚合 index：只做再导出与契约对象合并（禁止从本文件之外的 index 互相导入；包根 barrel 从这里取）；salesContracts 与 saleReturnContracts 保持分开导出——它们是两个独立页面的契约面，消费方按需取。
export * from './constants.js';
export * from './sales.js';
export * from './sale-return.js';
export * from './settlement.js';
