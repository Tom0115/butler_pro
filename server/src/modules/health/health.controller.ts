import { Controller, Get } from '@nestjs/common';
import { HealthSchema, type Health } from '@butler/api-contracts';
import { formatDateTime } from '../../common/utils/date.js';
import { Public } from '../auth/auth.decorators.js';

/** GET /api/health —— compose healthcheck 与前端启动自检用 */
@Controller('health')
export class HealthController {
  @Public()
  @Get()
  check(): Health {
    return HealthSchema.parse({
      status: 'ok',
      time: formatDateTime(new Date()),
      version: '0.1.0',
    });
  }
}
