import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { map } from 'rxjs';
import { ERR } from '@butler/api-contracts';

/**
 * 成功响应统一包装为 { code: 'OK', message: '', data }（api.md 响应协议）。
 * NestJS 对 POST 默认 201，此处统一收口为 HTTP 200（业务错误 200 的协议基线）。
 * 二进制响应（StreamableFile，api.md 文件流接口）不经 JSON 包装，原样透传。
 */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler) {
    const res = ctx.switchToHttp().getResponse();
    if (res.statusCode === HttpStatus.CREATED) {
      res.status(HttpStatus.OK);
    }
    return next.handle().pipe(
      map((data) => (data instanceof StreamableFile ? data : { code: ERR.OK, message: '', data })),
    );
  }
}
