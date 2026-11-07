import { HttpException } from '@nestjs/common';


export class BizException extends HttpException {
  constructor(
    public readonly bizCode: string,
    public readonly bizMessage: string,
    public readonly bizDetails?: unknown,
  ) {
    super({ code: bizCode, message: bizMessage, details: bizDetails }, 200);
  }
}
