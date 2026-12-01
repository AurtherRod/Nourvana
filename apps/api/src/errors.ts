import type { ErrorBody, FieldError } from '@fitbro/shared';

/** Application error mapped to the consistent JSON error body. */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly fields?: FieldError[],
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const GENERIC_500_MESSAGE = 'An unexpected error occurred.';

export function errorBody(code: string, message: string, fields?: FieldError[]): ErrorBody {
  return { error: { code, message, ...(fields ? { fields } : {}) } };
}
