import { ApiError } from '../api/errors';
import { Banner } from './kit';

export function describeLoadError(error: unknown): string {
  if (error instanceof ApiError && error.isNetworkError) return 'Cannot reach the server. Pull down to retry.';
  return 'Could not load data. Pull down to retry.';
}

export function ErrorText({ error }: { error: unknown }) {
  return error ? <Banner tone="red" text={describeLoadError(error)} icon="cloud-offline-outline" /> : null;
}
