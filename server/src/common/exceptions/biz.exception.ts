import { HttpException } from '@nestjs/common';
import type { ErrorCode } from '@butler/api-contracts';

export class BizException extends HttpException {
  constructor(
    public readonly bizCode: ErrorCode,
    public readonly bizMessage: string,
    public readonly bizDetails?: unknown,
  ) {
    super({ code: bizCode, message: bizMessage, details: bizDetails }, 200);
  }
}
