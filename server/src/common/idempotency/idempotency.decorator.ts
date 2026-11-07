import { SetMetadata } from '@nestjs/common';


export const IDEMPOTENCY_HEADER = 'x-idempotency-key';


export const IDEMPOTENT_KEY = 'idempotent';
export const Idempotent = () => SetMetadata(IDEMPOTENT_KEY, true);
