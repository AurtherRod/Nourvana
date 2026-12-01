import { AdjustmentReasonSchema } from '@fitbro/shared';
import { z } from 'zod';
import { withAudit } from '../audit.js';
import type { Db } from '../db.js';
import type { AdminContext } from './index.js';

/** Bounds mirror the CHECK constraints in migration 0002 (22.2, 22.3). */
export const SystemConfigBodySchema = z.object({
  earningRate: z.number().int().min(1).max(100_000),
  dailyCap: z.number().int().min(0).max(10_000),
});
export const UpdateSystemConfigBodySchema = SystemConfigBodySchema.extend({ reason: AdjustmentReasonSchema });
export type UpdateSystemConfigBody = z.infer<typeof UpdateSystemConfigBodySchema>;

export const SystemConfigResponseSchema = SystemConfigBodySchema.extend({ updatedAt: z.string() });
export type SystemConfigResponse = z.infer<typeof SystemConfigResponseSchema>;

interface ConfigRow {
  earning_rate: number;
  daily_cap: number;
  updated_at: Date;
}
const toConfig = (r: ConfigRow): SystemConfigResponse => ({
  earningRate: r.earning_rate,
  dailyCap: r.daily_cap,
  updatedAt: r.updated_at.toISOString(),
});

export async function getSystemConfig(db: Pick<Db, 'query'>): Promise<SystemConfigResponse> {
  const { rows } = await db.query<ConfigRow>(
    `SELECT earning_rate, daily_cap, updated_at FROM system_config WHERE id = 1`,
  );
  return toConfig(rows[0]!);
}

/**
 * Updates the Earning_Rate and Daily_Cap with a before/after Audit_Entry in one transaction (22.5).
 * Only system_config is written; past awards are untouched because Coin_Engine reads the config
 * on every award (22.4).
 */
export async function updateSystemConfig(
  db: Pick<Db, 'connect'>,
  input: UpdateSystemConfigBody & { adminId: string; requestId?: string | null },
): Promise<SystemConfigResponse> {
  return withAudit(db, async (tx, audit) => {
    const prev = await tx.query<ConfigRow>(
      `SELECT earning_rate, daily_cap, updated_at FROM system_config WHERE id = 1 FOR UPDATE`,
    );
    const { rows } = await tx.query<ConfigRow>(
      `UPDATE system_config SET earning_rate = $1, daily_cap = $2 WHERE id = 1
       RETURNING earning_rate, daily_cap, updated_at`,
      [input.earningRate, input.dailyCap],
    );
    const before = prev.rows[0]!;
    await audit({
      adminId: input.adminId,
      actionType: 'config_change',
      targetType: 'system_config',
      targetId: null, // audit_entries.target_id is a uuid; system_config is a singleton
      reason: input.reason,
      before: { earningRate: before.earning_rate, dailyCap: before.daily_cap },
      after: { earningRate: input.earningRate, dailyCap: input.dailyCap },
      requestId: input.requestId ?? null,
    });
    return toConfig(rows[0]!);
  });
}

export function registerSystemConfigRoutes(ctx: AdminContext): void {
  const { db, guard, route } = ctx;
  route({
    method: 'get',
    path: '/config',
    summary: 'Read the Earning_Rate and Daily_Cap (Super_Admin)',
    responses: { 200: SystemConfigResponseSchema },
    preHandler: [guard('super_admin')],
    handler: async () => getSystemConfig(db),
  });
  route({
    method: 'put',
    path: '/config',
    summary: 'Update the Earning_Rate and Daily_Cap, effective for future awards (Super_Admin)',
    body: UpdateSystemConfigBodySchema,
    responses: { 200: SystemConfigResponseSchema },
    preHandler: [guard('super_admin')],
    handler: async (req) =>
      updateSystemConfig(db, {
        ...(req.body as UpdateSystemConfigBody),
        adminId: req.caller!.userId,
        requestId: req.id,
      }),
  });
}
