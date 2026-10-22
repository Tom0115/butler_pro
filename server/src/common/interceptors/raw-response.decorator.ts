import { SetMetadata } from '@nestjs/common';

/**
 * 标记「原始响应」端点：响应拦截器跳过 `{code,message,data}` JSON 包装与幂等回填。
 *
 * 用途（2026-10-22）：`/api/metrics` 必须返回 Prometheus 纯文本，
 * 被包成 `{code:'OK',data:'...'}` 后抓取端会直接解析失败。
 *
 * 与 StreamableFile 的区别：那是"二进制流"（文件下载），这是"文本协议"（监控抓取），
 * 都不该套 JSON 信封，但原因不同，所以用显式元数据而不是靠类型判断——
 * 靠类型判断会在"返回 string 的普通接口"上误伤。
 */
export const RAW_RESPONSE_KEY = 'raw_response';

/** 声明该 handler 返回原始响应（不套 JSON 信封） */
export const RawResponse = () => SetMetadata(RAW_RESPONSE_KEY, true);
