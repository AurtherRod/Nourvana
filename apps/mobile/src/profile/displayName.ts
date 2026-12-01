import { DisplayNameSchema } from '@fitbro/shared';

/** Validates a display name with the shared validator (1 to 50 characters); returns an error message or null. */
export function validateDisplayName(value: string): string | null {
  const result = DisplayNameSchema.safeParse(value);
  return result.success ? null : 'Display name must be 1 to 50 characters.';
}
