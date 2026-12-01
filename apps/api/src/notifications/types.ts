/**
 * Notification_Service interface consumed by domain services (Coin_Engine, etc.).
 * Implementations must not throw into callers; callers invoke these fire-and-forget
 * after their DB transaction commits.
 */
export interface Notifier {
  /** Coins were awarded for a Step_Record (Requirement 9.2). */
  coinsEarned(userId: string, coins: number): Promise<void>;
  /** The user reached the Daily_Cap for the day (Requirement 9.3). */
  dailyCapReached(userId: string): Promise<void>;
  /** The user's User_Status changed (Requirement 17.10). Optional so test doubles need not implement it. */
  userStatusChanged?(userId: string, status: string): Promise<void>;
}

/** Default notifier that does nothing. */
export const noopNotifier: Notifier = {
  coinsEarned: async () => {},
  dailyCapReached: async () => {},
};
