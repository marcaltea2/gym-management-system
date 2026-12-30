import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { ConfigService } from '@nestjs/config';
import { Logger } from 'nestjs-pino';
import { buffer } from 'stream/consumers';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });

  const configService = app.get(ConfigService);

  const port = configService.get<number>('PORT', 3000);
  const frontendUrl = configService.get<string>(
    'FRONTEND_URL',
    'http://localhost:3001',
  );

  // API versioning through URL prefix
  app.setGlobalPrefix('api/v1');

  // Security headers
  app.use(helmet());

  // Parse cookies
  app.use(cookieParser());

  // Allow Next.js frontend to communicate with NestJS
  app.enableCors({
    origin: frontendUrl,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  // Use Pino as NestJS's application logger
  app.useLogger(app.get(Logger));

  // Flush buffered startup logs
  app.flushLogs();

  await app.listen(port);

  console.log(`Application running on: http://localhost:${port}/api/v1`);
}

bootstrap();
