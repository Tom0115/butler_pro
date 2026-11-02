import { SetMetadata } from '@nestjs/common';

// 标记原始响应端点：跳过 JSON 信封——/api/metrics 必须回 Prometheus 纯文本，套上 {code,message,data} 抓取端直接解析失败
export const RAW_RESPONSE_KEY = 'raw_response';

// 声明该 handler 返回原始响应（不套 JSON 信封）
export const RawResponse = () => SetMetadata(RAW_RESPONSE_KEY, true);
