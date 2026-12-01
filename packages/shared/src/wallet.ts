import { z } from 'zod';
import { IsoTimestampSchema, PaginationQuerySchema, UuidSchema, paginated } from './common.js';

export const TransactionTypeSchema = z.enum(['earn', 'redeem', 'refund', 'adjustment']);
export type TransactionType = z.infer<typeof TransactionTypeSchema>;

export const WalletSchema = z.object({
  balance: z.number().int().min(0),
  lifetimeCoinsEarned: z.number().int().min(0),
  /** Configured Daily_Cap in Coins per UTC day (read-only; lets clients show the remaining cap). */
  dailyCap: z.number().int().min(0),
});
export type Wallet = z.infer<typeof WalletSchema>;

export const TransactionSchema = z.object({
  id: UuidSchema,
  amount: z.number().int(),
  type: TransactionTypeSchema,
  reference: z.string().nullable(),
  createdAt: IsoTimestampSchema,
});
export type Transaction = z.infer<typeof TransactionSchema>;

/** Transaction history pages hold at most 50 items (Requirement 6.5). */
export const TRANSACTIONS_MAX_PAGE_SIZE = 50;
export const TransactionsQuerySchema = PaginationQuerySchema.extend({
  pageSize: z.coerce.number().int().min(1).max(TRANSACTIONS_MAX_PAGE_SIZE).default(TRANSACTIONS_MAX_PAGE_SIZE),
});
export const TransactionsResponseSchema = paginated(TransactionSchema);
export type TransactionsResponse = z.infer<typeof TransactionsResponseSchema>;
