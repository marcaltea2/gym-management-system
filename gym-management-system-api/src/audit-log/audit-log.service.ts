import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import {
  createAuditLogSchema,
  type CreateAuditLogDto,
} from './dto/create-audit-log-dto.js';
import { Prisma } from '../generated/prisma/client.js';

@Injectable()
export class AuditLogService {
  constructor(private readonly prisma: PrismaService) {}

  async log(dto: CreateAuditLogDto) {
    const data = createAuditLogSchema.parse(dto);

    const auditData = await this.prisma.auditLog.create({
      data: {
        tenantId: data.tenantId ?? null,
        userId: data.userId ?? null,

        action: data.action,
        entityType: data.entityType,
        entityId: data.entityId ?? null,

        oldValues:
          data.oldValues === undefined
            ? Prisma.DbNull
            : (data.oldValues as Prisma.InputJsonObject),

        newValues:
          data.newValues === undefined
            ? Prisma.DbNull
            : (data.newValues as Prisma.InputJsonObject),

        ipAddress: data.ipAddress ?? null,
        userAgent: data.userAgent ?? null,
      },
    });

    return { auditData };
  }
}
