import { z } from 'zod';
import { IsoDateSchema, IsoTimestampSchema, UuidSchema } from './common.js';

export const DataSourceSchema = z.enum(['healthkit', 'health_connect', 'pedometer']);
export type DataSource = z.infer<typeof DataSourceSchema>;

export const StepStatusSchema = z.enum(['accepted', 'rejected', 'flagged']);
export type StepStatus = z.infer<typeof StepStatusSchema>;

export const MAX_STEPS_PER_INTERVAL = 1_000_000;
export const MAX_INTERVALS_PER_SUBMISSION = 500;

/** One step interval (Requirement 3.6, 4.7, 4.8). */
export const StepIntervalSchema = z.object({
  startTime: IsoTimestampSchema,
  endTime: IsoTimestampSchema,
  steps: z.number().int().min(0).max(MAX_STEPS_PER_INTERVAL),
  dataSource: DataSourceSchema,
  deviceId: z.string().min(1).max(128),
  manualEntry: z.boolean(),
  tamperIndicator: z.boolean(),
});
export type StepInterval = z.infer<typeof StepIntervalSchema>;

/** Body of POST /steps (Requirement 13.1). */
export const StepSubmissionSchema = z.object({
  intervals: z.array(StepIntervalSchema).min(1).max(MAX_INTERVALS_PER_SUBMISSION),
});
export type StepSubmission = z.infer<typeof StepSubmissionSchema>;

export const StepRecordSchema = z.object({
  id: UuidSchema,
  startTime: IsoTimestampSchema,
  endTime: IsoTimestampSchema,
  steps: z.number().int().min(0),
  dataSource: DataSourceSchema,
  deviceId: z.string(),
  status: StepStatusSchema,
  reasonCode: z.string().nullable(),
  createdAt: IsoTimestampSchema,
});
export type StepRecord = z.infer<typeof StepRecordSchema>;

export const StepSubmissionResponseSchema = z.object({ records: z.array(StepRecordSchema) });
export type StepSubmissionResponse = z.infer<typeof StepSubmissionResponseSchema>;

export const DailyStatsQuerySchema = z
  .object({ from: IsoDateSchema, to: IsoDateSchema })
  .refine((v) => v.from <= v.to, { message: 'from must not be after to', path: ['to'] })
  .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 < 90, {
    message: 'Range must be at most 90 days',
    path: ['to'],
  });
export type DailyStatsQuery = z.infer<typeof DailyStatsQuerySchema>;

export const DailyStatSchema = z.object({
  date: IsoDateSchema,
  acceptedSteps: z.number().int().min(0),
  coinsEarned: z.number().int().min(0),
});
export const DailyStatsResponseSchema = z.object({ days: z.array(DailyStatSchema) });
export type DailyStatsResponse = z.infer<typeof DailyStatsResponseSchema>;

export const SummaryStatsResponseSchema = z.object({
  lifetimeSteps: z.number().int().min(0),
  lifetimeCoinsEarned: z.number().int().min(0),
  totalCoinsRedeemed: z.number().int().min(0),
  currentStreakDays: z.number().int().min(0),
});
export type SummaryStatsResponse = z.infer<typeof SummaryStatsResponseSchema>;
