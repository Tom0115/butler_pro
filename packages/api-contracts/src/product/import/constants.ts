// 商品导入 v2 容量与模板常量：单一事实源，前后端共用，禁止散写字面量。

/** 单文件（一次预检）最多行数 */
export const PRODUCT_IMPORT_ROWS_MAX = 2000;

/** 提交时每片最多行数（控事务时长、可独立重试） */
export const PRODUCT_IMPORT_COMMIT_CHUNK = 200;

/** 前端选文件的体积提示上限（字节） */
export const PRODUCT_IMPORT_FILE_MAX_BYTES = 10 * 1024 * 1024;

/** 模板版本标识（下载文件名/填写说明版本） */
export const PRODUCT_IMPORT_TEMPLATE_VERSION = 'v2';
