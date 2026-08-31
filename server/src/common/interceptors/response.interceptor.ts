import { Injectable } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { map } from 'rxjs';
import { ERR } from '@butler/api-contracts';

/** 成功响应统一包装为 { code: 'OK', message: '', data }（9.3 响应协议） */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler) {
    return next.handle().pipe(map((data) => ({ code: ERR.OK, message: '', data })));
  }
}
