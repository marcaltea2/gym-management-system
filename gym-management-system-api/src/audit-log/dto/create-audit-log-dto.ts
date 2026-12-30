import { z } from 'zod';
import { AuditAction } from '../../generated/prisma/enums.js';

export const createAuditLogSchema = z.object({
  tenantId: z.uuid().optional(),
  userId: z.uuid().optional(),

  action: z.enum(AuditAction),

  entityType: z.string().min(1).max(100),
  entityId: z.string().min(1).optional(),

  oldValues: z.record(z.string(), z.unknown()).optional(),
  newValues: z.record(z.string(), z.unknown()).optional(),

  ipAddress: z.string().optional(),
  userAgent: z.string().optional(),
});

export type CreateAuditLogDto = z.infer<
  typeof createAuditLogSchema
>;