import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { map } from 'rxjs';
import { ERR } from '@butler/api-contracts';
import { responseEnvelope } from '../utils/response-envelope.js';

@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler) {
    const res = ctx.switchToHttp().getResponse();
    if (res.statusCode === HttpStatus.CREATED) {
      res.status(HttpStatus.OK);
    }

    return next.handle().pipe(
      map((data) =>
        data instanceof StreamableFile
          ? data
          : responseEnvelope(ERR.OK, '', data),
      ),
    );
  }
}
