import type { StepInterval, StepStatus } from '@fitbro/shared';
import type { Queryable } from '../db.js';

export const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
export const MAX_CADENCE_STEPS_PER_SECOND = 4;
export const DAILY_ACCEPTED_STEPS_THRESHOLD = 50_000;

export const ReasonCode = {
  EndNotAfterStart: 'end_not_after_start',
  FutureEnd: 'future_end_time',
  ManualEntry: 'manual_entry',
  CadenceExceeded: 'cadence_exceeded',
  Tamper: 'tamper_indicator',
  DeviceOverlap: 'cross_device_overlap',
  DailyStepsExceeded: 'daily_steps_exceeded',
} as const;
export type ReasonCode = (typeof ReasonCode)[keyof typeof ReasonCode];

export interface ValidationDecision {
  status: StepStatus;
  /** Null only when accepted (Requirement 4.11). */
  reasonCode: ReasonCode | null;
}

/** Facts about stored data that the pure rules need. */
export interface ValidationContext {
  /** Server receipt time (epoch ms). */
  receivedAtMs: number;
  /** True if an earlier-received interval from a different device overlaps in time. */
  overlapsOtherDevice: boolean;
  /** Accepted steps the user already has on the interval's UTC day. */
  acceptedStepsToday: number;
}

export type ValidatableInterval = Pick<
  StepInterval,
  'startTime' | 'endTime' | 'steps' | 'manualEntry' | 'tamperIndicator'
>;

/**
 * Pure, total decision function. Ordered rules, first match wins
 * (Requirements 4.2 to 4.7, 4.9, 4.11).
 */
export function decideStepStatus(
  interval: ValidatableInterval,
  ctx: ValidationContext,
): ValidationDecision {
  const start = Date.parse(interval.startTime);
  const end = Date.parse(interval.endTime);

  if (!(end > start)) return { status: 'rejected', reasonCode: ReasonCode.EndNotAfterStart };
  if (end > ctx.receivedAtMs + FUTURE_TOLERANCE_MS) {
    return { status: 'rejected', reasonCode: ReasonCode.FutureEnd };
  }
  if (interval.manualEntry) return { status: 'rejected', reasonCode: ReasonCode.ManualEntry };
  const seconds = (end - start) / 1000;
  if (interval.steps / seconds > MAX_CADENCE_STEPS_PER_SECOND) {
    return { status: 'rejected', reasonCode: ReasonCode.CadenceExceeded };
  }
  if (interval.tamperIndicator) return { status: 'flagged', reasonCode: ReasonCode.Tamper };
  if (ctx.overlapsOtherDevice) return { status: 'flagged', reasonCode: ReasonCode.DeviceOverlap };
  if (ctx.acceptedStepsToday > DAILY_ACCEPTED_STEPS_THRESHOLD) {
    return { status: 'flagged', reasonCode: ReasonCode.DailyStepsExceeded };
  }
  return { status: 'accepted', reasonCode: null };
}

export interface ValidateParams {
  userId: string;
  deviceId: string;
  interval: ValidatableInterval;
  receivedAt: Date;
}

/**
 * DB-facing wrapper: loads overlap and daily-total context for the user, then
 * applies {@link decideStepStatus}. Does not persist; the caller stores the
 * status and reason code on the Step_Record.
 */
export async function validateStepInterval(
  db: Queryable,
  params: ValidateParams,
): Promise<ValidationDecision> {
  const { userId, deviceId, interval, receivedAt } = params;
  const start = Date.parse(interval.startTime);
  const end = Date.parse(interval.endTime);

  // Skip lookups when an earlier rule already decides (and for malformed ranges).
  const early = decideStepStatus(interval, {
    receivedAtMs: receivedAt.getTime(),
    overlapsOtherDevice: false,
    acceptedStepsToday: 0,
  });
  if (early.status === 'rejected' || interval.tamperIndicator) return early;

  const overlap = await db.query<{ found: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM step_records
        WHERE user_id = $1 AND device_id <> $2
          AND start_time < $4::timestamptz AND end_time > $3::timestamptz
     ) AS found`,
    [userId, deviceId, new Date(start).toISOString(), new Date(end).toISOString()],
  );

  const dayStart = new Date(start);
  dayStart.setUTCHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  const total = await db.query<{ total: string }>(
    `SELECT COALESCE(SUM(steps), 0)::text AS total FROM step_records
      WHERE user_id = $1 AND status = 'accepted'
        AND start_time >= $2::timestamptz AND start_time < $3::timestamptz`,
    [userId, dayStart.toISOString(), dayEnd.toISOString()],
  );

  return decideStepStatus(interval, {
    receivedAtMs: receivedAt.getTime(),
    overlapsOtherDevice: overlap.rows[0]?.found ?? false,
    acceptedStepsToday: Number(total.rows[0]?.total ?? 0),
  });
}
