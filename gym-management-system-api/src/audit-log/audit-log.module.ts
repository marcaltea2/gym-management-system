import { Module } from '@nestjs/common';
import { AuditLogService } from './audit-log.service.js';
import { CreateAuditLogDto } from './dto/create-audit-log-dto.js';
import { createAuditLogSchema } from './dto/create-audit-log-dto.js';

@Module({
  providers: [AuditLogService],
  exports: [AuditLogService]
})
export class AuditLogModule {}
