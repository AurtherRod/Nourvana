import { z } from 'zod';
import {
  AdjustmentReasonSchema,
  DisplayNameSchema,
  EmailSchema,
  IdempotencyKeySchema,
  IsoDateSchema,
  IsoTimestampSchema,
  PaginationQuerySchema,
  RoleSchema,
  UserStatusSchema,
  UuidSchema,
  paginated,
} from './common.js';
import { RewardCategorySchema, TierSchema } from './nourvana.js';
import { RedemptionStatusSchema, RewardSchema, FulfillmentDetailsSchema } from './rewards.js';
import { StepRecordSchema, StepStatusSchema } from './steps.js';
import { TransactionSchema } from './wallet.js';

export const AdminUserSchema = z.object({
  id: UuidSchema,
  email: EmailSchema,
  displayName: DisplayNameSchema,
  role: RoleSchema,
  status: UserStatusSchema,
  createdAt: IsoTimestampSchema,
  balance: z.number().int().min(0),
  lifetimeSteps: z.number().int().min(0),
  lifetimeCoinsEarned: z.number().int().min(0),
});
export type AdminUser = z.infer<typeof AdminUserSchema>;

export const AdminUserListQuerySchema = PaginationQuerySchema.extend({
  search: z.string().max(200).optional(),
  status: UserStatusSchema.optional(),
  role: RoleSchema.optional(),
  registeredFrom: IsoTimestampSchema.optional(),
  registeredTo: IsoTimestampSchema.optional(),
  sortBy: z.enum(['createdAt', 'lifetimeCoinsEarned', 'balance']).default('createdAt'),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
});
export type AdminUserListQuery = z.infer<typeof AdminUserListQuerySchema>;
export const AdminUserListResponseSchema = paginated(AdminUserSchema);

export const AdminUserDetailSchema = AdminUserSchema.extend({ avatarUrl: z.string().nullable() });
export type AdminUserDetail = z.infer<typeof AdminUserDetailSchema>;

export const AdminTransactionSchema = TransactionSchema.extend({ reason: z.string().nullable() });
export const AdminTransactionsResponseSchema = paginated(AdminTransactionSchema);

export const AdminStepRecordsQuerySchema = PaginationQuerySchema.extend({
  status: StepStatusSchema.optional(),
  from: IsoTimestampSchema.optional(),
  to: IsoTimestampSchema.optional(),
});
export const AdminStepRecordsResponseSchema = paginated(StepRecordSchema);

export const AdminDeviceSchema = z.object({
  deviceId: z.string().nullable(),
  platform: z.enum(['ios', 'android']).nullable(),
  lastSyncAt: IsoTimestampSchema.nullable(),
  hasDeviceToken: z.boolean(),
});
export const AdminDevicesResponseSchema = z.object({ items: z.array(AdminDeviceSchema) });

export const AdminUserIdParamsSchema = z.object({ id: UuidSchema });

/** Admin profile edit; uses the same display-name validator as the user path (17.1, 17.2). */
export const AdminEditProfileRequestSchema = z
  .object({
    displayName: DisplayNameSchema.optional(),
    email: EmailSchema.optional(),
    reason: AdjustmentReasonSchema.optional(),
  })
  .refine((v) => v.displayName !== undefined || v.email !== undefined, { message: 'No changes supplied' });
export type AdminEditProfileRequest = z.infer<typeof AdminEditProfileRequestSchema>;

export const UserStatusActionSchema = z.enum(['suspend', 'unsuspend', 'ban', 'unban']);
export const AdminUserStatusRequestSchema = z.object({
  action: UserStatusActionSchema,
  reason: AdjustmentReasonSchema,
});
export type AdminUserStatusRequest = z.infer<typeof AdminUserStatusRequestSchema>;

export const AssignRoleRequestSchema = z.object({ role: RoleSchema, reason: AdjustmentReasonSchema });
export type AssignRoleRequest = z.infer<typeof AssignRoleRequestSchema>;

export const DeleteUserRequestSchema = z.object({ confirmEmail: EmailSchema, reason: AdjustmentReasonSchema });
export type DeleteUserRequest = z.infer<typeof DeleteUserRequestSchema>;

export const ReviewDecisionRequestSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  reason: AdjustmentReasonSchema,
});
export type ReviewDecisionRequest = z.infer<typeof ReviewDecisionRequestSchema>;

export const ReviewQueueItemSchema = z.object({
  id: UuidSchema,
  kind: z.enum(['step_record', 'suspension']),
  userId: UuidSchema,
  status: StepStatusSchema.optional(),
  reasonCode: z.string().nullable(),
  createdAt: IsoTimestampSchema,
});
export const ReviewQueueResponseSchema = paginated(ReviewQueueItemSchema);

export const MAX_ADMIN_ADJUSTMENT = 10_000;
export const CoinAdjustmentRequestSchema = z.object({
  userId: UuidSchema,
  amount: z.number().int().refine((n) => n !== 0, { message: 'Amount must not be zero' }),
  reason: AdjustmentReasonSchema,
  idempotencyKey: IdempotencyKeySchema,
});
export type CoinAdjustmentRequest = z.infer<typeof CoinAdjustmentRequestSchema>;

export const CreateRewardRequestSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(2000),
  imageUrl: z.string().url().nullable().optional(),
  coinPrice: z.number().int().positive(),
  stock: z.number().int().min(0),
  active: z.boolean().default(true),
  category: RewardCategorySchema.nullable().optional(),
  requiredTier: TierSchema.optional(),
  partnerName: z.string().max(100).nullable().optional(),
  partnerUrl: z.string().url().max(500).nullable().optional(),
  couponCode: z.string().max(100).nullable().optional(),
});
export type CreateRewardRequest = z.infer<typeof CreateRewardRequestSchema>;
export const UpdateRewardRequestSchema = CreateRewardRequestSchema.partial();
export type UpdateRewardRequest = z.infer<typeof UpdateRewardRequestSchema>;
export const AdminRewardSchema = RewardSchema;

export const AdminRedemptionListQuerySchema = PaginationQuerySchema.extend({
  status: RedemptionStatusSchema.optional(),
});
export const FulfillRedemptionRequestSchema = z.object({ fulfillmentDetails: FulfillmentDetailsSchema });
export const FailRedemptionRequestSchema = z.object({ reason: AdjustmentReasonSchema });

export const SystemConfigSchema = z.object({
  earningRate: z.number().int().min(1).max(1_000_000),
  dailyCap: z.number().int().min(1).max(1_000_000),
});
export type SystemConfig = z.infer<typeof SystemConfigSchema>;
export const UpdateSystemConfigRequestSchema = SystemConfigSchema.extend({ reason: AdjustmentReasonSchema });

export const OverviewMetricsSchema = z.object({
  totalUsers: z.number().int().min(0),
  dailyActiveUsers: z.number().int().min(0),
  acceptedStepsToday: z.number().int().min(0),
  coinsIssuedToday: z.number().int().min(0),
  coinsRedeemedToday: z.number().int().min(0),
});
export const TrendQuerySchema = z.object({ from: IsoDateSchema, to: IsoDateSchema });
export const TrendPointSchema = z.object({
  date: IsoDateSchema,
  newUsers: z.number().int().min(0),
  dailyActiveUsers: z.number().int().min(0),
  acceptedSteps: z.number().int().min(0),
  coinsIssued: z.number().int().min(0),
  coinsRedeemed: z.number().int().min(0),
});
export const TrendResponseSchema = z.object({ days: z.array(TrendPointSchema) });

export const AuditEntrySchema = z.object({
  id: UuidSchema,
  adminId: UuidSchema.nullable(),
  actionType: z.string(),
  targetType: z.string(),
  targetId: UuidSchema.nullable(),
  reason: z.string().nullable(),
  beforeValue: z.unknown().nullable(),
  afterValue: z.unknown().nullable(),
  requestId: z.string().nullable(),
  createdAt: IsoTimestampSchema,
});
export type AuditEntry = z.infer<typeof AuditEntrySchema>;
export const AuditLogQuerySchema = PaginationQuerySchema.extend({
  adminId: UuidSchema.optional(),
  actionType: z.string().optional(),
  from: IsoTimestampSchema.optional(),
  to: IsoTimestampSchema.optional(),
});
export const AuditLogResponseSchema = paginated(AuditEntrySchema);
