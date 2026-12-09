import type { FastifyInstance } from 'fastify';
import {
  StepSubmissionResponseSchema,
  StepSubmissionSchema,
  type StepInterval,
  type StepRecord,
  type StepSubmission,
} from '@fitbro/shared';
import { settleDay, utcDayString } from '../nourvana/score.js';
import { requireAuth } from '../auth/middleware.js';
import { dispatchAwardNotifications, processStepRecord, type CoinAwardResult } from '../coins/engine.js';
import { withTransaction, type Db, type Queryable } from '../db.js';
import type { Notifier } from '../notifications/types.js';
import { defineRoute, type RouteRegistry } from '../openapi.js';
import { checkSuspension } from './suspension-watcher.js';
import { validateStepInterval } from './validator.js';

export interface StepRouteDeps {
  app: FastifyInstance;
  registry: RouteRegistry;
  db: Pick<Db, 'query' | 'connect'>;
  jwtSecret: string;
  notifier: Notifier;
}

interface StepRow {
  id: string;
  start_time: Date;
  end_time: Date;
  steps: number;
  data_source: StepRecord['dataSource'];
  device_id: string;
  status: StepRecord['status'];
  reason_code: string | null;
  created_at: Date;
}

const COLUMNS = `id, start_time, end_time, steps, data_source, device_id, status, reason_code, created_at`;

const toRecord = (r: StepRow): StepRecord => ({
  id: r.id,
  startTime: r.start_time.toISOString(),
  endTime: r.end_time.toISOString(),
  steps: r.steps,
  dataSource: r.data_source,
  deviceId: r.device_id,
  status: r.status,
  reasonCode: r.reason_code,
  createdAt: r.created_at.toISOString(),
});

async function findExisting(q: Queryable, userId: string, i: StepInterval): Promise<StepRecord | null> {
  const { rows } = await q.query<StepRow>(
    `SELECT ${COLUMNS} FROM step_records
      WHERE user_id = $1 AND device_id = $2 AND start_time = $3::timestamptz AND end_time = $4::timestamptz`,
    [userId, i.deviceId, i.startTime, i.endTime],
  );
  return rows[0] ? toRecord(rows[0]) : null;
}

export interface SubmitResult {
  records: StepRecord[];
  /** True if at least one interval was newly stored. */
  created: boolean;
}

/**
 * Handles intervals in order (validator context depends on earlier ones). Each new interval is
 * validated, stored, and then either awarded (accepted) or checked for suspension (flagged) in a
 * single transaction. Award notifications are dispatched after commit.
 */
export async function submitSteps(
  db: Pick<Db, 'query' | 'connect'>,
  notifier: Notifier,
  userId: string,
  submission: StepSubmission,
): Promise<SubmitResult> {
  const records: StepRecord[] = [];
  let created = false;
  for (const interval of submission.intervals) {
    const existing = await findExisting(db, userId, interval);
    if (existing) {
      records.push(existing);
      continue;
    }
    let outcome: { record: StepRecord; award: CoinAwardResult | null };
    try {
      outcome = await withTransaction(db, async (tx) => {
        const receivedAt = new Date();
        const decision = await validateStepInterval(tx, { userId, deviceId: interval.deviceId, interval, receivedAt });
        const { rows } = await tx.query<StepRow>(
          `INSERT INTO step_records
             (user_id, device_id, start_time, end_time, steps, data_source, tamper_indicator,
              status, reason_code, received_at)
           VALUES ($1, $2, $3::timestamptz, $4::timestamptz, $5, $6, $7, $8, $9, $10)
           RETURNING ${COLUMNS}`,
          [
            userId, interval.deviceId, interval.startTime, interval.endTime, interval.steps,
            interval.dataSource, interval.tamperIndicator, decision.status, decision.reasonCode, receivedAt,
          ],
        );
        const row = rows[0]!;
        let award: CoinAwardResult | null = null;
        if (decision.status === 'accepted') {
          award = await processStepRecord(tx, row.id);
          await settleDay(tx, userId, utcDayString(new Date(interval.startTime)));
        }
        else if (decision.status === 'flagged') await checkSuspension(tx, userId, receivedAt);
        return { record: toRecord(row), award };
      });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        // Concurrent submission of the same interval won the race: treat as duplicate.
        const raced = await findExisting(db, userId, interval);
        if (raced) {
          records.push(raced);
          continue;
        }
      }
      throw err;
    }
    created = true;
    records.push(outcome.record);
    if (outcome.award) dispatchAwardNotifications(notifier, outcome.award);
  }
  return { records, created };
}

export function registerStepRoutes({ app, registry, db, jwtSecret, notifier }: StepRouteDeps): void {
  defineRoute(app, registry, {
    method: 'post',
    path: '/steps',
    summary: 'Submit step intervals (201 if any new, 200 if all duplicates)',
    body: StepSubmissionSchema,
    responses: { 200: StepSubmissionResponseSchema, 201: StepSubmissionResponseSchema },
    preHandler: [requireAuth({ db, jwtSecret })],
    handler: async (req, reply) => {
      const { records, created } = await submitSteps(db, notifier, req.auth!.userId, req.body as StepSubmission);
      return reply.status(created ? 201 : 200).send({ records });
    },
  });
}
