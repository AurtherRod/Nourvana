import { z } from 'zod';
import { RewardCategorySchema, TierSchema, ClaimSchema } from './nourvana.js';
import { IdempotencyKeySchema, IsoTimestampSchema, PaginationQuerySchema, UuidSchema, paginated } from './common.js';

export const RedemptionStatusSchema = z.enum(['pending', 'fulfilled', 'failed', 'refunded']);
export type RedemptionStatus = z.infer<typeof RedemptionStatusSchema>;

export const RewardSchema = z.object({
  id: UuidSchema,
  title: z.string().min(1),
  description: z.string(),
  imageUrl: z.string().url().nullable(),
  coinPrice: z.number().int().positive(),
  stock: z.number().int().min(0),
  active: z.boolean(),
  category: RewardCategorySchema.nullable(),
  requiredTier: TierSchema,
  partnerName: z.string().nullable(),
});
export type Reward = z.infer<typeof RewardSchema>;

export const RewardsQuerySchema = PaginationQuerySchema.extend({
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  /** `true` lists every category, not just the member's chosen ones. */
  all: z.enum(['true', 'false']).optional(),
});
export const RewardsResponseSchema = paginated(RewardSchema);
export type RewardsResponse = z.infer<typeof RewardsResponseSchema>;

export const RedeemRequestSchema = z.object({
  rewardId: UuidSchema,
  idempotencyKey: IdempotencyKeySchema,
});
export type RedeemRequest = z.infer<typeof RedeemRequestSchema>;

export const FulfillmentDetailsSchema = z.object({ voucherCode: z.string().optional(), note: z.string().max(2000).optional() });
export type FulfillmentDetails = z.infer<typeof FulfillmentDetailsSchema>;

export const RedemptionSchema = z.object({
  id: UuidSchema,
  rewardId: UuidSchema,
  rewardTitle: z.string(),
  coinPrice: z.number().int().positive(),
  status: RedemptionStatusSchema,
  fulfillmentDetails: FulfillmentDetailsSchema.nullable(),
  createdAt: IsoTimestampSchema,
  claim: ClaimSchema.nullable(),
});
export type Redemption = z.infer<typeof RedemptionSchema>;

export const RedemptionsQuerySchema = PaginationQuerySchema;
export const RedemptionsResponseSchema = paginated(RedemptionSchema);
export type RedemptionsResponse = z.infer<typeof RedemptionsResponseSchema>;
