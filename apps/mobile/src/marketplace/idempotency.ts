export type RandomSource = () => number;

/** New idempotency key (1 to 128 characters, per the shared schema). */
export function generateIdempotencyKey(now: number = Date.now(), random: RandomSource = Math.random): string {
  const part = () => Math.floor(random() * 0x100000000).toString(16).padStart(8, '0');
  return `redeem-${now.toString(36)}-${part()}${part()}`;
}

/**
 * Tracks the idempotency key of the in-flight redemption attempt per reward. The same key is
 * returned until the attempt resolves, so retrying after a network failure or server error can
 * never create a second redemption (Requirement 7.8).
 */
export class RedeemAttempts {
  private readonly keys = new Map<string, string>();

  constructor(private readonly newKey: () => string = () => generateIdempotencyKey()) {}

  keyFor(rewardId: string): string {
    let key = this.keys.get(rewardId);
    if (!key) {
      key = this.newKey();
      this.keys.set(rewardId, key);
    }
    return key;
  }

  /** Call when the attempt reached a definitive outcome (success or a non-retryable rejection). */
  resolve(rewardId: string): void {
    this.keys.delete(rewardId);
  }
}
