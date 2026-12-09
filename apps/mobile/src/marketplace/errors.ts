import { ApiError } from '../api/errors';

export interface RedeemErrorInfo {
  message: string;
  /** True when retrying the same attempt (same idempotency key) may succeed. */
  retryable: boolean;
}

/** Maps a redemption failure to a user-facing message (Requirements 7.4, 7.5). */
export function describeRedeemError(error: unknown): RedeemErrorInfo {
  if (error instanceof ApiError) {
    if (error.isNetworkError) {
      return { message: 'Cannot reach the server. Check your connection and try again.', retryable: true };
    }
    switch (error.code) {
      case 'INSUFFICIENT_BALANCE':
        return { message: "You don't have enough points for this reward.", retryable: false };
      case 'TIER_LOCKED':
        return { message: 'This reward unlocks at a higher tier. Keep earning points to get there.', retryable: false };
      case 'OUT_OF_STOCK':
        return { message: 'This reward is out of stock.', retryable: false };
      case 'REWARD_INACTIVE':
      case 'REWARD_NOT_FOUND':
        return { message: 'This reward is no longer available.', retryable: false };
      default:
        if (error.status >= 500) {
          return { message: 'Something went wrong on our side. Please try again.', retryable: true };
        }
        return { message: error.message, retryable: false };
    }
  }
  return { message: 'Something went wrong. Please try again.', retryable: true };
}

export const REDEMPTION_STATUS_LABELS = {
  pending: 'Pending',
  fulfilled: 'Fulfilled',
  failed: 'Failed',
  refunded: 'Refunded',
} as const;
