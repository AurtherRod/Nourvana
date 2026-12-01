import { ApiError } from '../api/errors';

/** Turns an API error into a message suitable for showing under a form. */
export function describeAuthError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.isNetworkError) return 'Cannot reach the server. Check your connection and try again.';
    if (error.fields?.length) return error.fields.map((f) => f.message).join('\n');
    return error.message;
  }
  return 'Something went wrong. Please try again.';
}
