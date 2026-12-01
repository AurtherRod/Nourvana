import { DisplayNameSchema } from '@fitbro/shared';
import { AppError } from '../errors.js';

/**
 * Validates a display name with the shared validator (1 to 50 characters).
 * Used by the user path and the admin path so both enforce identical rules
 * (Requirements 8.2, 8.3, 17.1, 17.2). Throws a 400 AppError with a field error.
 */
export function validateDisplayName(input: unknown, field = 'displayName'): string {
  const result = DisplayNameSchema.safeParse(input);
  if (!result.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', [
      { path: field, message: result.error.issues[0]?.message ?? 'Invalid display name' },
    ]);
  }
  return result.data;
}
