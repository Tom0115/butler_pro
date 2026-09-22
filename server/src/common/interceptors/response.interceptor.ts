import { HttpStatus, Injectable } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { map } from 'rxjs';
import { ERR } from '@butler/api-contracts';

/**
 * 成功响应统一包装为 { code: 'OK', message: '', data }（api.md 响应协议）。
 * NestJS 对 POST 默认 201，此处统一收口为 HTTP 200（业务错误 200 的协议基线）。
 */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler) {
    const res = ctx.switchToHttp().getResponse();
    if (!res.statusCode || res.statusCode === HttpStatus.CREATED) {
      res.status(HttpStatus.OK);
    }
    return next.handle().pipe(map((data) => ({ code: ERR.OK, message: '', data })));
  }
}
