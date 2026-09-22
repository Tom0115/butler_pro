import { HttpException } from '@nestjs/common';

/** 业务异常：HTTP 200 + 业务错误码（api.md 响应协议——业务错误不走 4xx/5xx） */
export class BizException extends HttpException {
  constructor(
    public readonly bizCode: string,
    public readonly bizMessage: string,
    public readonly bizDetails?: unknown,
  ) {
    super({ code: bizCode, message: bizMessage, details: bizDetails }, 200);
  }
}
