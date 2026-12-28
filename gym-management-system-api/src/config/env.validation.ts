import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),

  PORT: z.coerce.number().default(3000),

  FRONTEND_URL: z
    .string()
    .url()
    .default('http://localhost:3001'),

  DATABASE_URL: z.string().min(1),
  DATABASE_URL_UNPOOLED: z.string().min(1),
});

export function validate(config: Record<string, unknown>) {
  return envSchema.parse(config);
}