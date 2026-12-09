import {
  AdjustmentReasonSchema,
  CreateRewardRequestSchema,
  PaginationQuerySchema,
  RewardSchema,
  UuidSchema,
  paginated,
  type Reward,
} from '@fitbro/shared';
import { z } from 'zod';
import { withAudit } from '../audit.js';
import type { Queryable } from '../db.js';
import { AppError } from '../errors.js';
import { defineRoute } from '../openapi.js';
import { validate } from '../validation.js';
import type { AdminContext } from './index.js';
import {
  IMAGE_TYPES,
  REWARD_IMAGE_MAX_BYTES,
  decodeImage,
  localStorageFromEnv,
  type ImageMime,
  type ImageStorage,
} from './reward-images.js';

/** Requirement 20.2: titles are 1 to 100 characters (tighter than the shared schema's cap). */
const TITLE = z.string().min(1).max(100);

const CreateBody = CreateRewardRequestSchema.extend({ title: TITLE });
/** Stock changes go through the dedicated endpoint so they always carry a reason (20.5). */
const UpdateBody = CreateBody.omit({ stock: true })
  .partial()
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'At least one field is required.' });
const StockBody = z.object({ stock: z.number().int().min(0), reason: AdjustmentReasonSchema });
const IdParams = z.object({ id: UuidSchema });
const ListQuery = PaginationQuerySchema;
const ImageBody = z.object({
  contentType: z.enum(Object.keys(IMAGE_TYPES) as [ImageMime, ...ImageMime[]]),
  /** Base64-encoded file bytes (no data: prefix). */
  data: z.string().min(1),
});
const AdminReward = RewardSchema.extend({
  redemptionCount: z.number().int().min(0),
  partnerUrl: z.string().nullable(),
  couponCode: z.string().nullable(),
});
type AdminRewardDto = z.infer<typeof AdminReward>;

/** Base64 of the max image plus JSON framing. */
const IMAGE_BODY_LIMIT = Math.ceil((REWARD_IMAGE_MAX_BYTES * 4) / 3) + 1024;

interface RewardRow {
  id: string;
  title: string;
  description: string | null;
  image_url: string | null;
  coin_price: number;
  stock: number;
  active: boolean;
  category?: Reward['category'];
  required_tier?: Reward['requiredTier'];
  partner_name?: string | null;
  partner_url?: string | null;
  coupon_code?: string | null;
  redemption_count?: string | number;
}

const toDto = (r: RewardRow): AdminRewardDto => ({
  id: r.id,
  title: r.title,
  description: r.description ?? '',
  imageUrl: r.image_url,
  coinPrice: r.coin_price,
  stock: r.stock,
  active: r.active,
  category: r.category ?? null,
  requiredTier: r.required_tier ?? 'nour',
  partnerName: r.partner_name ?? null,
  partnerUrl: r.partner_url ?? null,
  couponCode: r.coupon_code ?? null,
  redemptionCount: Number(r.redemption_count ?? 0),
});

/** Audit snapshot: the plain Reward fields. */
const snapshot = (r: RewardRow): Reward => {
  const rest: Partial<ReturnType<typeof toDto>> = { ...toDto(r) };
  delete rest.redemptionCount;
  delete rest.partnerUrl;
  delete rest.couponCode;
  return rest as Reward;
};

const notFound = () => new AppError(404, 'REWARD_NOT_FOUND', 'Reward not found.');

async function lockReward(tx: Queryable, id: string): Promise<RewardRow> {
  const { rows } = await tx.query<RewardRow>(`SELECT * FROM rewards WHERE id = $1 FOR UPDATE`, [id]);
  if (!rows[0]) throw notFound();
  return rows[0];
}

async function getReward(q: Queryable, id: string): Promise<AdminRewardDto> {
  const { rows } = await q.query<RewardRow>(
    `SELECT r.*, (SELECT count(*) FROM redemptions d WHERE d.reward_id = r.id) AS redemption_count
       FROM rewards r WHERE r.id = $1`,
    [id],
  );
  if (!rows[0]) throw notFound();
  return toDto(rows[0]);
}

export function createAdminRewardsModule(storage: ImageStorage) {
  return function registerAdminRewardRoutes(ctx: AdminContext): void {
    const { app, registry, db, guard, route } = ctx;
    const callerOf = (req: { caller?: { userId: string } }) => req.caller!;
    const idOf = (req: { params: unknown }) => (req.params as { id: string }).id;

    route({
      method: 'get',
      path: '/rewards',
      summary: 'List active and inactive rewards with redemption counts; Administrator or higher',
      query: ListQuery,
      responses: { 200: paginated(AdminReward) },
      preHandler: [guard('admin')],
      handler: async (req) => {
        const { page, pageSize } = req.query as z.infer<typeof ListQuery>;
        const total = Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM rewards`)).rows[0]!.n);
        const { rows } = await db.query<RewardRow>(
          `SELECT r.*, (SELECT count(*) FROM redemptions d WHERE d.reward_id = r.id) AS redemption_count
             FROM rewards r ORDER BY r.created_at DESC, r.id DESC LIMIT $1 OFFSET $2`,
          [pageSize, (page - 1) * pageSize],
        );
        return { items: rows.map(toDto), page, pageSize, total };
      },
    });

    route({
      method: 'post',
      path: '/rewards',
      summary: 'Create a reward; Administrator or higher',
      body: CreateBody,
      responses: { 201: AdminReward },
      preHandler: [guard('admin')],
      handler: async (req, reply) => {
        const b = req.body as z.infer<typeof CreateBody>;
        const caller = callerOf(req);
        const id = await withAudit(db, async (tx, audit) => {
          const { rows } = await tx.query<RewardRow>(
            `INSERT INTO rewards (title, description, image_url, coin_price, stock, active,
                                  category, required_tier, partner_name, partner_url, coupon_code)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
            [
              b.title, b.description, b.imageUrl ?? null, b.coinPrice, b.stock, b.active,
              b.category ?? null, b.requiredTier ?? 'nour', b.partnerName ?? null, b.partnerUrl ?? null,
              b.couponCode ?? null,
            ],
          );
          await audit({
            adminId: caller.userId,
            actionType: 'reward_create',
            targetType: 'reward',
            targetId: rows[0]!.id,
            before: null,
            after: snapshot(rows[0]!),
            requestId: req.id,
          });
          return rows[0]!.id;
        });
        return reply.status(201).send(await getReward(db, id));
      },
    });

    route({
      method: 'patch',
      path: '/rewards/:id',
      summary: 'Update reward title, description, image, price or active flag; Administrator or higher',
      params: IdParams,
      body: UpdateBody,
      responses: { 200: AdminReward },
      preHandler: [guard('admin')],
      handler: async (req) => {
        const id = idOf(req);
        const b = req.body as z.infer<typeof UpdateBody>;
        const caller = callerOf(req);
        await withAudit(db, async (tx, audit) => {
          const before = await lockReward(tx, id);
          const { rows } = await tx.query<RewardRow>(
            `UPDATE rewards SET title = $2, description = $3, image_url = $4, coin_price = $5, active = $6,
                    category = $7, required_tier = $8, partner_name = $9, partner_url = $10, coupon_code = $11
              WHERE id = $1 RETURNING *`,
            [
              id,
              b.title ?? before.title,
              b.description ?? before.description,
              b.imageUrl === undefined ? before.image_url : b.imageUrl,
              b.coinPrice ?? before.coin_price,
              b.active ?? before.active,
              b.category === undefined ? (before.category ?? null) : b.category,
              b.requiredTier ?? before.required_tier ?? 'nour',
              b.partnerName === undefined ? (before.partner_name ?? null) : b.partnerName,
              b.partnerUrl === undefined ? (before.partner_url ?? null) : b.partnerUrl,
              b.couponCode === undefined ? (before.coupon_code ?? null) : b.couponCode,
            ],
          );
          await audit({
            adminId: caller.userId,
            actionType: 'reward_update',
            targetType: 'reward',
            targetId: id,
            before: snapshot(before),
            after: snapshot(rows[0]!),
            requestId: req.id,
          });
        });
        return getReward(db, id);
      },
    });

    route({
      method: 'post',
      path: '/rewards/:id/deactivate',
      summary: 'Deactivate a reward; existing redemptions are retained; Administrator or higher',
      params: IdParams,
      responses: { 200: AdminReward },
      preHandler: [guard('admin')],
      handler: async (req) => {
        const id = idOf(req);
        const caller = callerOf(req);
        await withAudit(db, async (tx, audit) => {
          const before = await lockReward(tx, id);
          if (!before.active) return; // already inactive: nothing to change or audit
          await tx.query(`UPDATE rewards SET active = false WHERE id = $1`, [id]);
          await audit({
            adminId: caller.userId,
            actionType: 'reward_deactivate',
            targetType: 'reward',
            targetId: id,
            before: { active: true },
            after: { active: false },
            requestId: req.id,
          });
        });
        return getReward(db, id);
      },
    });

    route({
      method: 'put',
      path: '/rewards/:id/stock',
      summary: 'Set reward stock (>= 0) with an Adjustment_Reason; Administrator or higher',
      params: IdParams,
      body: StockBody,
      responses: { 200: AdminReward },
      preHandler: [guard('admin')],
      handler: async (req) => {
        const id = idOf(req);
        const { stock, reason } = req.body as z.infer<typeof StockBody>;
        const caller = callerOf(req);
        await withAudit(db, async (tx, audit) => {
          const before = await lockReward(tx, id);
          await tx.query(`UPDATE rewards SET stock = $2 WHERE id = $1`, [id, stock]);
          await audit({
            adminId: caller.userId,
            actionType: 'reward_stock_set',
            targetType: 'reward',
            targetId: id,
            reason,
            before: { stock: before.stock },
            after: { stock },
            requestId: req.id,
          });
        });
        return getReward(db, id);
      },
    });

    // Image upload: base64 JSON body (no multipart dependency). Registered directly so the route
    // can raise its own body limit above Fastify's 1 MB default.
    const uploadDoc = {
      method: 'post' as const,
      path: '/admin/rewards/:id/image',
      summary: 'Upload a reward image (PNG, JPEG or WebP, max 2 MB, base64 JSON body); Administrator or higher',
      params: IdParams,
      body: ImageBody,
      responses: { 200: AdminReward },
    };
    registry.add(uploadDoc);
    app.route({
      method: 'POST',
      url: uploadDoc.path,
      bodyLimit: IMAGE_BODY_LIMIT,
      preHandler: [guard('admin'), validate({ params: IdParams, body: ImageBody })],
      handler: async (req) => {
        const id = idOf(req);
        const { contentType, data } = req.body as z.infer<typeof ImageBody>;
        const caller = callerOf(req);
        const bytes = decodeImage(data, contentType);
        await getReward(db, id); // 404 before anything is written to storage
        const { url } = await storage.save(bytes, contentType);
        await withAudit(db, async (tx, audit) => {
          const before = await lockReward(tx, id);
          await tx.query(`UPDATE rewards SET image_url = $2 WHERE id = $1`, [id, url]);
          await audit({
            adminId: caller.userId,
            actionType: 'reward_image_upload',
            targetType: 'reward',
            targetId: id,
            before: { imageUrl: before.image_url },
            after: { imageUrl: url },
            requestId: req.id,
          });
        });
        return getReward(db, id);
      },
    });

    // Public read of stored images, so the returned imageUrl resolves.
    defineRoute(app, registry, {
      method: 'get',
      path: '/uploads/rewards/:name',
      summary: 'Serve an uploaded reward image',
      params: z.object({ name: z.string().max(100) }),
      handler: async (req, reply) => {
        const img = await storage.read((req.params as { name: string }).name);
        if (!img) throw new AppError(404, 'NOT_FOUND', 'Resource not found.');
        return reply
          .header('content-type', img.mime)
          .header('x-content-type-options', 'nosniff')
          .header('cache-control', 'public, max-age=31536000, immutable')
          .send(img.bytes);
      },
    });
  };
}

export const registerAdminRewardRoutes = (ctx: AdminContext): void =>
  createAdminRewardsModule(localStorageFromEnv())(ctx);
