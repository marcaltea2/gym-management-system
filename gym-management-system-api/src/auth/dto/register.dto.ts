
import { z } from 'zod';

export const registerSchema = z.object({
  email: z.email().trim().toLowerCase(),

  password: z.string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password must not exceed 128 characters'),

  firstName: z.string()
    .trim()
    .min(1, 'First name is required')
    .max(100),

  lastName: z.string()
    .trim()
    .min(1, 'Last name is required')
    .max(100),

  phone: z.string()
    .trim()
    .optional(),
});

export type RegisterDto = z.infer<typeof registerSchema>;
