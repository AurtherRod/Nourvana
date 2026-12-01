import { z } from 'zod';

/** ISO 8601 UTC timestamp string, e.g. 2024-01-01T00:00:00.000Z (Requirement 13.3). */
export const IsoTimestampSchema = z.string().datetime();
export type IsoTimestamp = z.infer<typeof IsoTimestampSchema>;

/** Calendar date (UTC) as YYYY-MM-DD. */
export const IsoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

export const UuidSchema = z.string().uuid();

export const RoleSchema = z.enum(['user', 'support', 'admin', 'super_admin']);
export type Role = z.infer<typeof RoleSchema>;

export const UserStatusSchema = z.enum(['active', 'suspended', 'banned']);
export type UserStatus = z.infer<typeof UserStatusSchema>;

/**
 * Shared display-name validator (1 to 50 characters), used by both the user
 * profile path and the Admin_API edit path (Requirements 8.2, 8.3, 17.1).
 */
export const DISPLAY_NAME_MIN = 1;
export const DISPLAY_NAME_MAX = 50;
export const DisplayNameSchema = z.string().min(DISPLAY_NAME_MIN).max(DISPLAY_NAME_MAX);

export const EmailSchema = z.string().email().max(254);
export const PasswordSchema = z.string().min(8).max(128);
export const IdempotencyKeySchema = z.string().min(1).max(128);
export const AdjustmentReasonSchema = z.string().min(5).max(500);

export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

export const paginated = <T extends z.ZodTypeAny>(item: T) =>
  z.object({
    items: z.array(item),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    total: z.number().int().min(0),
  });
