import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { requestIdMiddleware } from './common/middleware/request-id.middleware.js';
import { requestDeadlineMiddleware } from './common/middleware/request-deadline.js';
import { REQUEST_TIMEOUT_MS } from './common/interceptors/timeout.interceptor.js';
import { httpMetricsMiddleware } from './common/metrics/http-metrics.middleware.js';
import { PrismaService } from './modules/prisma/prisma.service.js';


const BODY_LIMIT = '2mb';


export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['log', 'warn', 'error'],

    bodyParser: false,
  });
  const config = app.get(ConfigService);


  const httpsEnabled = config.get<boolean>('httpsEnabled') ?? false;
  app.use(
    helmet({

      hsts: httpsEnabled,
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          baseUri: ["'self'"],
          scriptSrc: ["'self'"],

          styleSrc: ["'self'", "'unsafe-inline'"],

          imgSrc: ["'self'", 'data:', 'blob:'],
          fontSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          formAction: ["'self'"],

          ...(httpsEnabled ? { upgradeInsecureRequests: [] } : {}),
        },
      },

      crossOriginResourcePolicy: { policy: 'same-origin' },
      frameguard: { action: 'deny' },
    }),
  );


  const httpAdapter = app.getHttpAdapter().getInstance();

  httpAdapter.use(requestIdMiddleware);




  httpAdapter.use(
    requestDeadlineMiddleware(config.get<number>('requestTimeoutMs') ?? REQUEST_TIMEOUT_MS),
  );


  httpAdapter.use(httpMetricsMiddleware);


  app.useBodyParser('json', { limit: BODY_LIMIT });
  app.useBodyParser('urlencoded', { limit: BODY_LIMIT, extended: true });


  await app.get(PrismaService).assertSessionTimezone();

  app.setGlobalPrefix('api');

  app.enableShutdownHooks();


  if (config.get<boolean>('trustProxy')) {
    httpAdapter.set('trust proxy', 1);
  }

  return app;
}
