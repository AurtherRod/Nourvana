import { z } from 'zod';
import { IsoDateSchema, IsoTimestampSchema } from './common.js';

/* ---------- Scoring and tier rules (from nourvanaclub.com) ---------- */
export const SCORE_RULES = {
  /** 10 points per 100 steps. */
  stepPointsPer100: 10,
  /** Steps stop counting at 12,000 (1,200 points). */
  stepCap: 12_000,
  /** 2 points per minute under the baseline. */
  screenPointsPerMinute: 2,
  screenBaselineMinutes: 300,
  screenPointsCap: 600,
  disciplineBonus: 150,
  streakStep: 0.05,
  streakMax: 2.5,
} as const;

export const TIERS = ['nour', 'rise', 'flow', 'nirvana'] as const;
export const TierSchema = z.enum(TIERS);
export type Tier = z.infer<typeof TierSchema>;
export const TIER_THRESHOLDS: Record<Tier, number> = { nour: 0, rise: 1_000, flow: 5_000, nirvana: 15_000 };
export const TIER_LABELS: Record<Tier, string> = { nour: 'Nour', rise: 'Rise', flow: 'Flow', nirvana: 'Nirvana' };

/** Tier for lifetime points earned (spending points never lowers a tier). */
export function tierForPoints(points: number): Tier {
  if (points >= TIER_THRESHOLDS.nirvana) return 'nirvana';
  if (points >= TIER_THRESHOLDS.flow) return 'flow';
  if (points >= TIER_THRESHOLDS.rise) return 'rise';
  return 'nour';
}
export function tierRank(t: Tier): number {
  return TIERS.indexOf(t);
}
export function nextTier(t: Tier): Tier | null {
  return TIERS[tierRank(t) + 1] ?? null;
}

export function streakMultiplier(streakDays: number): number {
  return Math.min(SCORE_RULES.streakMax, Math.round((1 + SCORE_RULES.streakStep * Math.max(0, streakDays)) * 100) / 100);
}

export interface ScoreInput {
  steps: number;
  /** Null when the member has not logged screen time for the day. */
  screenMinutes: number | null;
  /** Null when no limit is set. */
  screenLimitMinutes: number | null;
  streakDays: number;
}
export interface ScoreBreakdown {
  stepPoints: number;
  screenPoints: number;
  disciplinePoints: number;
  multiplier: number;
  total: number;
}
export function computeScore(i: ScoreInput): ScoreBreakdown {
  const steps = Math.min(Math.max(0, Math.floor(i.steps)), SCORE_RULES.stepCap);
  const stepPoints = Math.floor(steps / 100) * SCORE_RULES.stepPointsPer100;
  const screenPoints =
    i.screenMinutes === null
      ? 0
      : Math.min(
          SCORE_RULES.screenPointsCap,
          Math.max(0, SCORE_RULES.screenBaselineMinutes - i.screenMinutes) * SCORE_RULES.screenPointsPerMinute,
        );
  const honoured = i.screenMinutes !== null && i.screenLimitMinutes !== null && i.screenMinutes <= i.screenLimitMinutes;
  const disciplinePoints = honoured ? SCORE_RULES.disciplineBonus : 0;
  const multiplier = streakMultiplier(i.streakDays);
  const total = Math.round((stepPoints + screenPoints + disciplinePoints) * multiplier);
  return { stepPoints, screenPoints, disciplinePoints, multiplier, total };
}

/* ---------- BMI (Indian cut-offs: 23 and 25) ---------- */
export type BmiCategory = 'underweight' | 'healthy' | 'overweight' | 'obese';
export function computeBmi(heightCm: number, weightKg: number): number {
  const m = heightCm / 100;
  return Math.round((weightKg / (m * m)) * 10) / 10;
}
export function bmiCategory(bmi: number): BmiCategory {
  if (bmi < 18.5) return 'underweight';
  if (bmi < 23) return 'healthy';
  if (bmi < 25) return 'overweight';
  return 'obese';
}

/* ---------- Profile ---------- */
export const SexSchema = z.enum(['male', 'female', 'other', 'prefer_not_to_say']);
export type Sex = z.infer<typeof SexSchema>;
export const LanguageSchema = z.enum(['en', 'hi', 'bn']);
export type Language = z.infer<typeof LanguageSchema>;
export const RewardCategorySchema = z.enum(['entertainment', 'food_beverage', 'e_commerce', 'travel']);
export type RewardCategory = z.infer<typeof RewardCategorySchema>;
export const REWARD_CATEGORY_LABELS: Record<RewardCategory, string> = {
  entertainment: 'Entertainment',
  food_beverage: 'Food & Beverage',
  e_commerce: 'E-Commerce',
  travel: 'Travel',
};

export const MemberDetailsRequestSchema = z.object({
  displayName: z.string().trim().min(1).max(50),
  dateOfBirth: IsoDateSchema,
  sex: SexSchema,
  heightCm: z.number().min(50).max(260),
  weightKg: z.number().min(15).max(400),
  city: z.string().trim().min(1).max(80),
  country: z.string().trim().min(1).max(80),
});
export type MemberDetailsRequest = z.infer<typeof MemberDetailsRequestSchema>;
/** Height and weight can be edited later from Profile (BMI recalculates). */
export const BodyUpdateRequestSchema = z.object({
  heightCm: z.number().min(50).max(260),
  weightKg: z.number().min(15).max(400),
});
export type BodyUpdateRequest = z.infer<typeof BodyUpdateRequestSchema>;
export const CategoriesRequestSchema = z.object({
  categories: z.array(RewardCategorySchema).min(1).max(4),
});
export type CategoriesRequest = z.infer<typeof CategoriesRequestSchema>;
export const AppLimitRequestSchema = z.object({ screenLimitMinutes: z.number().int().min(15).max(1440) });
export type AppLimitRequest = z.infer<typeof AppLimitRequestSchema>;

/* ---------- Consent ---------- */
export const POLICY_VERSION = '2026-11-29';
export const ConsentRequestSchema = z.object({
  language: LanguageSchema,
  /** Must be true; the account cannot be set up without it. */
  required: z.literal(true),
  partnerSharing: z.boolean(),
});
export type ConsentRequest = z.infer<typeof ConsentRequestSchema>;
export const PartnerConsentRequestSchema = z.object({ granted: z.boolean() });
export const ConsentStateSchema = z.object({
  required: z.boolean(),
  partnerSharing: z.boolean(),
  policyVersion: z.string().nullable(),
  language: LanguageSchema,
});
export type ConsentState = z.infer<typeof ConsentStateSchema>;

/* ---------- Logging and dashboard ---------- */
/** Device-measured daily metrics (never typed by the member). Up to the last 3 UTC days. */
export const DeviceMetricsRequestSchema = z.object({
  deviceId: z.string().min(1).max(200),
  tamperIndicator: z.boolean(),
  days: z
    .array(
      z.object({
        day: IsoDateSchema,
        /** Total foreground app time from Android Usage access; omitted where unavailable (iOS). */
        screenMinutes: z.number().int().min(0).max(1440).optional(),
        /** Asleep time ending on this day, from Health Connect / HealthKit (manual entries excluded). */
        sleepMinutes: z.number().int().min(0).max(1440).optional(),
      }),
    )
    .min(1)
    .max(3),
});
export type DeviceMetricsRequest = z.infer<typeof DeviceMetricsRequestSchema>;

/** Location fixes recorded during the day, used only to verify steps were walked. */
export const LOCATION_RETENTION_DAYS = 30;
export const LocationBatchRequestSchema = z.object({
  deviceId: z.string().min(1).max(200),
  samples: z
    .array(
      z.object({
        t: IsoTimestampSchema,
        lat: z.number().min(-90).max(90),
        lon: z.number().min(-180).max(180),
        accuracy: z.number().min(0).max(10_000),
        mocked: z.boolean(),
      }),
    )
    .min(1)
    .max(2000),
});
export type LocationBatchRequest = z.infer<typeof LocationBatchRequestSchema>;

export const TodaySchema = z.object({
  date: IsoDateSchema,
  /** Steps the phone measured. */
  steps: z.number().int(),
  /** Measured steps that location confirms were walked; only these earn points. */
  verifiedSteps: z.number().int(),
  screenMinutes: z.number().int().nullable(),
  sleepMinutes: z.number().int().nullable(),
  appLimitHonoured: z.boolean(),
  stepPoints: z.number().int(),
  screenPoints: z.number().int(),
  disciplinePoints: z.number().int(),
  multiplier: z.number(),
  points: z.number().int(),
  /**
   * Screen and discipline points the member is on track for today. They are paid only after the
   * day ends, from the device's final screen time, so they cannot be claimed early.
   */
  pendingPoints: z.number().int(),
  /** False when today's screen time came from a device flagged as tampered (rooted, emulator). */
  screenVerified: z.boolean(),
});
export type Today = z.infer<typeof TodaySchema>;

export const NourvanaMeSchema = z.object({
  displayName: z.string(),
  setupComplete: z.boolean(),
  hasRequiredConsent: z.boolean(),
  hasDetails: z.boolean(),
  hasCategories: z.boolean(),
  consent: ConsentStateSchema,
  details: z
    .object({
      dateOfBirth: IsoDateSchema,
      sex: SexSchema,
      heightCm: z.number(),
      weightKg: z.number(),
      city: z.string(),
      country: z.string(),
    })
    .nullable(),
  bmi: z.object({ value: z.number(), category: z.enum(['underweight', 'healthy', 'overweight', 'obese']) }).nullable(),
  categories: z.array(RewardCategorySchema),
  screenLimitMinutes: z.number().int().nullable(),
  inviteCode: z.string().nullable(),
  balance: z.number().int(),
  lifetimePoints: z.number().int(),
  tier: TierSchema,
  nextTier: TierSchema.nullable(),
  pointsToNextTier: z.number().int().nullable(),
  streakDays: z.number().int(),
  streakMultiplier: z.number(),
  today: TodaySchema,
});
export type NourvanaMe = z.infer<typeof NourvanaMeSchema>;

export const WeeklySummarySchema = z.object({
  days: z.array(z.object({ date: IsoDateSchema, points: z.number().int(), steps: z.number().int() })),
  totalPoints: z.number().int(),
  previousTotalPoints: z.number().int(),
  /** Percent change vs the previous 7 days; null when there is no previous data. */
  growthPercent: z.number().nullable(),
  totalSteps: z.number().int(),
  averageScreenMinutes: z.number().nullable(),
  averageSleepMinutes: z.number().nullable(),
  bestStreak: z.number().int(),
});
export type WeeklySummary = z.infer<typeof WeeklySummarySchema>;

/* ---------- Access: waitlist and invite ---------- */
export const WaitlistRequestSchema = z.object({ email: z.string().email().max(254) });
export const InviteCheckQuerySchema = z.object({ code: z.string().min(4).max(32) });

/* ---------- Partner redemption ---------- */
export const ClaimSchema = z.object({
  mode: z.enum(['partner', 'coupon']),
  /** One-time token, only when the member consented to partner sharing. */
  redemptionToken: z.string().nullable(),
  partnerName: z.string().nullable(),
  partnerUrl: z.string().nullable(),
  couponCode: z.string().nullable(),
});
export type Claim = z.infer<typeof ClaimSchema>;
export const PartnerWebhookSchema = z.object({
  token: z.string().min(8).max(200),
  status: z.literal('fulfilled'),
});
export const UpdatedAtSchema = IsoTimestampSchema;

/* ---------- Admin: waitlist, member view, club stats ---------- */
export const WaitlistStatusSchema = z.enum(['pending', 'approved']);
export const WaitlistEntrySchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  status: WaitlistStatusSchema,
  inviteCode: z.string().nullable(),
  approvedAt: IsoTimestampSchema.nullable(),
  usedAt: IsoTimestampSchema.nullable(),
  createdAt: IsoTimestampSchema,
});
export type WaitlistEntry = z.infer<typeof WaitlistEntrySchema>;
export const WaitlistQuerySchema = z.object({
  status: WaitlistStatusSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export const WaitlistApproveRequestSchema = z.union([
  z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }),
  /** Weekly batch: approve the N oldest pending entries. */
  z.object({ oldest: z.number().int().min(1).max(500) }),
]);
export type WaitlistApproveRequest = z.infer<typeof WaitlistApproveRequestSchema>;

export const AdminMemberSchema = z.object({
  tier: TierSchema,
  lifetimePoints: z.number().int(),
  balance: z.number().int(),
  streakDays: z.number().int(),
  setupComplete: z.boolean(),
  details: NourvanaMeSchema.shape.details,
  bmi: NourvanaMeSchema.shape.bmi,
  categories: z.array(RewardCategorySchema),
  screenLimitMinutes: z.number().int().nullable(),
  inviteCode: z.string().nullable(),
  invitedBy: z.string().nullable(),
  consent: ConsentStateSchema,
  recentDays: z.array(
    z.object({ date: IsoDateSchema, steps: z.number().int(), verifiedSteps: z.number().int(), screenMinutes: z.number().int().nullable(), points: z.number().int(), untrusted: z.boolean() }),
  ),
  consentLog: z.array(
    z.object({ purpose: z.enum(['required', 'partner_sharing']), granted: z.boolean(), policyVersion: z.string(), language: LanguageSchema, createdAt: IsoTimestampSchema }),
  ),
});
export type AdminMember = z.infer<typeof AdminMemberSchema>;

export const ClubStatsSchema = z.object({
  tiers: z.record(TierSchema, z.number().int()),
  waitlistPending: z.number().int(),
  waitlistApproved: z.number().int(),
  setupComplete: z.number().int(),
  partnerSharingOptIn: z.number().int(),
  loggedToday: z.number().int(),
  categories: z.record(RewardCategorySchema, z.number().int()),
});
export type ClubStats = z.infer<typeof ClubStatsSchema>;
