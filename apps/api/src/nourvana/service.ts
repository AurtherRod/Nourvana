import {
  POLICY_VERSION,
  TIER_THRESHOLDS,
  bmiCategory,
  computeScore,
  computeBmi,
  nextTier,
  streakMultiplier,
  tierForPoints,
  type AppLimitRequest,
  type BodyUpdateRequest,
  type ConsentRequest,
  type ConsentState,
  type Language,
  type DeviceMetricsRequest,
  type LocationBatchRequest,
  LOCATION_RETENTION_DAYS,
  type MemberDetailsRequest,
  type NourvanaMe,
  type RewardCategory,
  type Sex,
  type WeeklySummary,
} from '@fitbro/shared';
import { withTransaction, type Db, type Queryable } from '../db.js';
import { AppError } from '../errors.js';
import { currentStreak, settleDay, utcDayString } from './score.js';

type Pool = Pick<Db, 'query' | 'connect'>;
const DAY_MS = 86_400_000;

interface UserRow {
  display_name: string | null;
  date_of_birth: string | null;
  sex: Sex | null;
  height_cm: string | null;
  weight_kg: string | null;
  city: string | null;
  country: string | null;
  language: Language;
  reward_categories: RewardCategory[];
  screen_limit_minutes: number | null;
  setup_completed_at: Date | null;
  invite_code: string | null;
  deleted_at: Date | null;
}

export async function getConsent(q: Queryable, userId: string): Promise<ConsentState> {
  const { rows } = await q.query<{ purpose: string; granted: boolean; policy_version: string; language: Language }>(
    `SELECT DISTINCT ON (purpose) purpose, granted, policy_version, language
       FROM consent_log WHERE user_id = $1 ORDER BY purpose, created_at DESC, id DESC`,
    [userId],
  );
  const required = rows.find((r) => r.purpose === 'required');
  const partner = rows.find((r) => r.purpose === 'partner_sharing');
  const lang = await q.query<{ language: Language }>(`SELECT language FROM users WHERE id = $1`, [userId]);
  return {
    required: required?.granted ?? false,
    partnerSharing: (required?.granted ?? false) && (partner?.granted ?? false),
    policyVersion: required?.policy_version ?? null,
    language: required?.language ?? lang.rows[0]?.language ?? 'en',
  };
}

/** Logs the required consent and the separate partner-sharing choice (one row each). */
export async function saveConsent(db: Pool, userId: string, input: ConsentRequest): Promise<ConsentState> {
  await withTransaction(db, async (tx) => {
    await tx.query(`UPDATE users SET language = $2 WHERE id = $1`, [userId, input.language]);
    await tx.query(
      `INSERT INTO consent_log (user_id, purpose, granted, policy_version, language)
       VALUES ($1, 'required', true, $2, $3), ($1, 'partner_sharing', $4, $2, $3)`,
      [userId, POLICY_VERSION, input.language, input.partnerSharing],
    );
  });
  return getConsent(db, userId);
}

export async function setPartnerConsent(db: Pool, userId: string, granted: boolean): Promise<ConsentState> {
  const current = await getConsent(db, userId);
  if (!current.required) throw new AppError(409, 'CONSENT_REQUIRED', 'Required consent has not been given.');
  await db.query(
    `INSERT INTO consent_log (user_id, purpose, granted, policy_version, language)
     VALUES ($1, 'partner_sharing', $2, $3, $4)`,
    [userId, granted, POLICY_VERSION, current.language],
  );
  return getConsent(db, userId);
}

async function loadUser(q: Queryable, userId: string): Promise<UserRow> {
  const { rows } = await q.query<UserRow>(
    `SELECT display_name, to_char(date_of_birth, 'YYYY-MM-DD') AS date_of_birth, sex, height_cm, weight_kg,
            city, country, language, reward_categories, screen_limit_minutes, setup_completed_at,
            invite_code, deleted_at
       FROM users WHERE id = $1`,
    [userId],
  );
  const u = rows[0];
  if (!u || u.deleted_at) throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required.');
  return u;
}

export async function lifetimePoints(q: Queryable, userId: string): Promise<number> {
  const { rows } = await q.query<{ n: string }>(
    `SELECT COALESCE(SUM(amount), 0) AS n FROM transactions WHERE user_id = $1 AND type = 'earn'`,
    [userId],
  );
  return Number(rows[0]?.n ?? 0);
}

export async function getMe(db: Pick<Db, 'query'>, userId: string, now: Date = new Date()): Promise<NourvanaMe> {
  const u = await loadUser(db, userId);
  const today = utcDayString(now);
  const [consent, wallet, lifetime, streak, score, log] = await Promise.all([
    getConsent(db, userId),
    db.query<{ balance: number }>(`SELECT balance FROM wallets WHERE user_id = $1`, [userId]),
    lifetimePoints(db, userId),
    currentStreak(db, userId, today),
    db.query<{ steps: number; verified_steps: number; step_points: number; screen_points: number; discipline_points: number; multiplier: string; points: number }>(
      `SELECT steps, verified_steps, step_points, screen_points, discipline_points, multiplier, points
         FROM daily_scores WHERE user_id = $1 AND day = $2::date`,
      [userId, today],
    ),
    db.query<{ screen_minutes: number | null; sleep_minutes: number | null; untrusted: boolean }>(
      `SELECT screen_minutes, sleep_minutes, untrusted FROM daily_logs WHERE user_id = $1 AND day = $2::date`,
      [userId, today],
    ),
  ]);
  const hasDetails = !!(u.date_of_birth && u.sex && u.height_cm && u.weight_kg && u.city && u.country);
  const height = u.height_cm ? Number(u.height_cm) : null;
  const weight = u.weight_kg ? Number(u.weight_kg) : null;
  const bmiValue = height && weight ? computeBmi(height, weight) : null;
  const tier = tierForPoints(lifetime);
  const next = nextTier(tier);
  const sc = score.rows[0];
  const screen = log.rows[0]?.screen_minutes ?? null;
  const todayMultiplier = sc ? Number(sc.multiplier) : streakMultiplier(streak + 1);
  const projected =
    screen === null || log.rows[0]?.untrusted
      ? null
      : computeScore({ steps: 0, screenMinutes: screen, screenLimitMinutes: u.screen_limit_minutes, streakDays: 0 });
  const pendingPoints = projected ? Math.round((projected.screenPoints + projected.disciplinePoints) * todayMultiplier) : 0;
  return {
    displayName: u.display_name ?? '',
    setupComplete: u.setup_completed_at !== null,
    hasRequiredConsent: consent.required,
    hasDetails,
    hasCategories: u.reward_categories.length > 0,
    consent,
    details: hasDetails
      ? {
          dateOfBirth: u.date_of_birth!,
          sex: u.sex!,
          heightCm: height!,
          weightKg: weight!,
          city: u.city!,
          country: u.country!,
        }
      : null,
    bmi: bmiValue === null ? null : { value: bmiValue, category: bmiCategory(bmiValue) },
    categories: u.reward_categories,
    screenLimitMinutes: u.screen_limit_minutes,
    inviteCode: u.invite_code,
    balance: wallet.rows[0]?.balance ?? 0,
    lifetimePoints: lifetime,
    tier,
    nextTier: next,
    pointsToNextTier: next ? TIER_THRESHOLDS[next] - lifetime : null,
    streakDays: streak,
    streakMultiplier: streakMultiplier(streak),
    today: {
      date: today,
      steps: sc?.steps ?? 0,
      verifiedSteps: sc?.verified_steps ?? 0,
      screenMinutes: screen,
      sleepMinutes: log.rows[0]?.sleep_minutes ?? null,
      appLimitHonoured: (projected?.disciplinePoints ?? 0) > 0,
      stepPoints: sc?.step_points ?? 0,
      screenPoints: sc?.screen_points ?? 0,
      disciplinePoints: sc?.discipline_points ?? 0,
      multiplier: todayMultiplier,
      points: sc?.points ?? 0,
      pendingPoints,
      screenVerified: !(log.rows[0]?.untrusted ?? false),
    },
  };
}

export async function saveDetails(db: Pick<Db, 'query'>, userId: string, d: MemberDetailsRequest): Promise<void> {
  const dob = Date.parse(`${d.dateOfBirth}T00:00:00Z`);
  if (Number.isNaN(dob) || dob > Date.now() || new Date(dob).getUTCFullYear() < 1900) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Enter a valid date of birth.', [
      { path: 'dateOfBirth', message: 'Enter a valid date of birth.' },
    ]);
  }
  await db.query(
    `UPDATE users SET display_name = $2, date_of_birth = $3::date, sex = $4, height_cm = $5, weight_kg = $6,
            city = $7, country = $8 WHERE id = $1 AND deleted_at IS NULL`,
    [userId, d.displayName, d.dateOfBirth, d.sex, d.heightCm, d.weightKg, d.city, d.country],
  );
}

export async function saveBody(db: Pick<Db, 'query'>, userId: string, b: BodyUpdateRequest): Promise<void> {
  await db.query(`UPDATE users SET height_cm = $2, weight_kg = $3 WHERE id = $1 AND deleted_at IS NULL`, [
    userId,
    b.heightCm,
    b.weightKg,
  ]);
}

export async function saveCategories(db: Pick<Db, 'query'>, userId: string, categories: RewardCategory[]): Promise<void> {
  await db.query(`UPDATE users SET reward_categories = $2 WHERE id = $1 AND deleted_at IS NULL`, [
    userId,
    [...new Set(categories)],
  ]);
}

export async function saveAppLimit(db: Pick<Db, 'query'>, userId: string, a: AppLimitRequest): Promise<void> {
  await db.query(`UPDATE users SET screen_limit_minutes = $2 WHERE id = $1 AND deleted_at IS NULL`, [
    userId,
    a.screenLimitMinutes,
  ]);
}

/** Marks first-run setup done. Requires consent, details and at least one reward category. */
export async function completeSetup(db: Pick<Db, 'query'>, userId: string): Promise<void> {
  const me = await getMe(db, userId);
  if (!me.hasRequiredConsent) throw new AppError(409, 'CONSENT_REQUIRED', 'Required consent has not been given.');
  if (!me.hasDetails) throw new AppError(409, 'PROFILE_INCOMPLETE', 'Complete your profile first.');
  if (!me.hasCategories) throw new AppError(409, 'PROFILE_INCOMPLETE', 'Choose at least one reward category.');
  await db.query(`UPDATE users SET setup_completed_at = COALESCE(setup_completed_at, now()) WHERE id = $1`, [userId]);
}

const DAY_MS_ = 86_400_000;

/**
 * Stores device-measured screen time and sleep for up to the last 3 UTC days, then rescoring
 * those days. Screen time only ever grows within a day and is locked to the first device that
 * reported it, so a second, idle phone cannot replace a busy one. Readings from a device flagged
 * as tampered (rooted, emulator, mock location) are kept for review but never scored.
 */
export async function saveDeviceMetrics(db: Pool, userId: string, input: DeviceMetricsRequest, now: Date = new Date()): Promise<void> {
  const today = utcDayString(now);
  const earliest = utcDayString(new Date(Date.parse(`${today}T00:00:00Z`) - 2 * DAY_MS_));
  for (const d of input.days) {
    if (d.day > today || d.day < earliest) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Metrics can only be reported for the last 3 days.', [
        { path: 'days', message: 'Day out of range.' },
      ]);
    }
  }
  await withTransaction(db, async (tx) => {
    for (const d of input.days) {
      await tx.query(
        `INSERT INTO daily_logs (user_id, day, screen_minutes, sleep_minutes, screen_device_id, screen_reported_at, sleep_reported_at, untrusted)
         VALUES ($1, $2::date, $3, $4, CASE WHEN $3::int IS NULL THEN NULL ELSE $5 END,
                 CASE WHEN $3::int IS NULL THEN NULL ELSE now() END, CASE WHEN $4::int IS NULL THEN NULL ELSE now() END, $6)
         ON CONFLICT (user_id, day) DO UPDATE SET
           screen_minutes = CASE
             WHEN $3::int IS NULL THEN daily_logs.screen_minutes
             WHEN daily_logs.screen_device_id IS NOT NULL AND daily_logs.screen_device_id <> $5 THEN daily_logs.screen_minutes
             ELSE GREATEST(COALESCE(daily_logs.screen_minutes, 0), $3) END,
           screen_device_id = COALESCE(daily_logs.screen_device_id, CASE WHEN $3::int IS NULL THEN NULL ELSE $5 END),
           screen_reported_at = CASE WHEN $3::int IS NULL THEN daily_logs.screen_reported_at ELSE now() END,
           sleep_minutes = COALESCE($4, daily_logs.sleep_minutes),
           sleep_reported_at = CASE WHEN $4::int IS NULL THEN daily_logs.sleep_reported_at ELSE now() END,
           untrusted = daily_logs.untrusted OR $6`,
        [userId, d.day, d.screenMinutes ?? null, d.sleepMinutes ?? null, input.deviceId, input.tamperIndicator],
      );
      await settleDay(tx, userId, d.day, now);
    }
  });
}

/**
 * Stores location fixes for step verification (last 3 days only), drops fixes older than the
 * retention window, and rescoring the days they cover.
 */
export async function saveLocations(db: Pool, userId: string, input: LocationBatchRequest, now: Date = new Date()): Promise<{ stored: number }> {
  const earliest = now.getTime() - 3 * DAY_MS_;
  const latest = now.getTime() + 5 * 60_000;
  const rows = input.samples.filter((s) => {
    const t = Date.parse(s.t);
    return t >= earliest && t <= latest;
  });
  const days = new Set(rows.map((s) => s.t.slice(0, 10)));
  let stored = 0;
  await withTransaction(db, async (tx) => {
    for (const s of rows) {
      const r = await tx.query(
        `INSERT INTO location_samples (user_id, device_id, recorded_at, lat, lon, accuracy, mocked)
         VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING`,
        [userId, input.deviceId, s.t, s.lat, s.lon, s.accuracy, s.mocked],
      );
      stored += r.rowCount ?? 0;
    }
    await tx.query(`DELETE FROM location_samples WHERE user_id = $1 AND recorded_at < now() - make_interval(days => $2)`, [
      userId,
      LOCATION_RETENTION_DAYS,
    ]);
    for (const day of days) await settleDay(tx, userId, day, now);
  });
  return { stored };
}

export async function getWeekly(db: Pick<Db, 'query'>, userId: string, now: Date = new Date()): Promise<WeeklySummary> {
  const end = Date.parse(`${utcDayString(now)}T00:00:00Z`);
  const from = utcDayString(new Date(end - 13 * DAY_MS));
  const [scores, logs, best] = await Promise.all([
    db.query<{ day: string; points: number; steps: number }>(
      `SELECT to_char(day, 'YYYY-MM-DD') AS day, points, steps FROM daily_scores
        WHERE user_id = $1 AND day >= $2::date`,
      [userId, from],
    ),
    db.query<{ day: string; screen_minutes: number | null; sleep_minutes: number | null }>(
      `SELECT to_char(day, 'YYYY-MM-DD') AS day, screen_minutes, sleep_minutes FROM daily_logs
        WHERE user_id = $1 AND day >= $2::date`,
      [userId, from],
    ),
    db.query<{ n: number | null }>(`SELECT max(streak_days) AS n FROM daily_scores WHERE user_id = $1`, [userId]),
  ]);
  const byDay = new Map(scores.rows.map((r) => [r.day, r]));
  const days: WeeklySummary['days'] = [];
  for (let i = 6; i >= 0; i--) {
    const date = utcDayString(new Date(end - i * DAY_MS));
    days.push({ date, points: byDay.get(date)?.points ?? 0, steps: byDay.get(date)?.steps ?? 0 });
  }
  const thisWeekStart = utcDayString(new Date(end - 6 * DAY_MS));
  let previous = 0;
  for (const r of scores.rows) if (r.day < thisWeekStart) previous += r.points;
  const total = days.reduce((a, d) => a + d.points, 0);
  const avg = (vals: Array<number | null>): number | null => {
    const v = vals.filter((x): x is number => x !== null);
    return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
  };
  const recent = logs.rows.filter((r) => r.day >= thisWeekStart);
  return {
    days,
    totalPoints: total,
    previousTotalPoints: previous,
    growthPercent: previous > 0 ? Math.round(((total - previous) / previous) * 100) : null,
    totalSteps: days.reduce((a, d) => a + d.steps, 0),
    averageScreenMinutes: avg(recent.map((r) => r.screen_minutes)),
    averageSleepMinutes: avg(recent.map((r) => r.sleep_minutes)),
    bestStreak: best.rows[0]?.n ?? 0,
  };
}

/** Everything held about the member, for the "download my data" request. */
export async function exportData(db: Pick<Db, 'query'>, userId: string): Promise<Record<string, unknown>> {
  const me = await getMe(db, userId);
  const [consents, scores, logs, redemptions, locations] = await Promise.all([
    db.query(`SELECT purpose, granted, policy_version, language, created_at FROM consent_log WHERE user_id = $1 ORDER BY created_at`, [userId]),
    db.query(`SELECT * FROM daily_scores WHERE user_id = $1 ORDER BY day`, [userId]),
    db.query(`SELECT * FROM daily_logs WHERE user_id = $1 ORDER BY day`, [userId]),
    db.query(
      `SELECT r.id, w.title, r.coin_price, r.status, r.claim_mode, r.partner_shared, r.created_at
         FROM redemptions r JOIN rewards w ON w.id = r.reward_id WHERE r.user_id = $1 ORDER BY r.created_at`,
      [userId],
    ),
    db.query(`SELECT recorded_at, lat, lon, accuracy, mocked FROM location_samples WHERE user_id = $1 ORDER BY recorded_at`, [userId]),
  ]);
  return {
    exportedAt: new Date().toISOString(),
    profile: me,
    consentLog: consents.rows,
    dailyScores: scores.rows,
    dailyLogs: logs.rows,
    redemptions: redemptions.rows,
    locationSamples: locations.rows,
  };
}

export async function joinWaitlist(db: Pick<Db, 'query'>, email: string): Promise<void> {
  await db.query(`INSERT INTO waitlist (email) VALUES ($1) ON CONFLICT DO NOTHING`, [email.trim()]);
}

/**
 * Valid when it belongs to a member, is an unused code from an approved waitlist entry,
 * or is listed in BOOTSTRAP_INVITE_CODES.
 */
export async function resolveInvite(
  q: Queryable,
  code: string,
): Promise<{ valid: boolean; inviterId: string | null; waitlistId: string | null }> {
  const c = code.trim().toUpperCase();
  const { rows } = await q.query<{ id: string }>(`SELECT id FROM users WHERE invite_code = $1 AND deleted_at IS NULL`, [c]);
  if (rows[0]) return { valid: true, inviterId: rows[0].id, waitlistId: null };
  const wl = await q.query<{ id: string }>(
    `SELECT id FROM waitlist WHERE invite_code = $1 AND status = 'approved' AND used_at IS NULL`,
    [c],
  );
  if (wl.rows[0]) return { valid: true, inviterId: null, waitlistId: wl.rows[0].id };
  const boot = (process.env.BOOTSTRAP_INVITE_CODES ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  return { valid: boot.includes(c), inviterId: null, waitlistId: null };
}
