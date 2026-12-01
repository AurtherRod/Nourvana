import { Badge } from '../components/Badge.js';
import { useState, type FormEvent } from 'react';
import type { Reward } from '@fitbro/shared';
import { useAuth } from '../auth/AuthContext.js';
import { EmptyState } from '../components/EmptyState.js';
import { Pager } from '../components/Pager.js';
import { errMsg, sendJson } from '../components/sendJson.js';
import { TextConfirm } from '../components/TextConfirm.js';
import { toQuery, useApiData } from '../components/useApiData.js';
import { reasonError } from './UserDetail.js';

export type AdminReward = Reward & { redemptionCount: number };
interface Page {
  items: AdminReward[];
  page: number;
  pageSize: number;
  total: number;
}

const PAGE_SIZE = 25;
export const NO_REWARDS_MESSAGE = 'No rewards yet.';
export const TITLE_MAX = 100;
export const DESCRIPTION_MAX = 2000;
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

export interface RewardDraft {
  title: string;
  description: string;
  coinPrice: string;
  stock: string;
  active: boolean;
}

const isNonNegInt = (s: string) => /^\d+$/.test(s.trim());

/** Client-side mirror of the API rules; returns field -> message. */
export function validateReward(d: RewardDraft, withStock: boolean): Record<string, string> {
  const e: Record<string, string> = {};
  if (d.title.trim().length < 1 || d.title.length > TITLE_MAX) e.title = `Title must be 1 to ${TITLE_MAX} characters.`;
  if (d.description.length > DESCRIPTION_MAX) e.description = `Description must be at most ${DESCRIPTION_MAX} characters.`;
  if (!isNonNegInt(d.coinPrice) || Number(d.coinPrice) <= 0) e.coinPrice = 'Coin price must be a whole number greater than 0.';
  if (withStock && (!isNonNegInt(d.stock) || !Number.isSafeInteger(Number(d.stock)))) e.stock = 'Stock must be a whole number, 0 or more.';
  return e;
}

export function validateImage(file: { type: string; size: number }): string | null {
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) return 'Image must be PNG, JPEG or WebP.';
  if (file.size > IMAGE_MAX_BYTES) return 'Image must be 2 MB or smaller.';
  return null;
}

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(new Error('Could not read the image file.'));
    r.readAsDataURL(file);
  });
}

function RewardForm({ reward, onDone, onCancel }: { reward: AdminReward | null; onDone: () => void; onCancel: () => void }) {
  const { api } = useAuth();
  const [d, setD] = useState<RewardDraft>({
    title: reward?.title ?? '',
    description: reward?.description ?? '',
    coinPrice: reward ? String(reward.coinPrice) : '',
    stock: reward ? String(reward.stock) : '0',
    active: reward?.active ?? true,
  });
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errors = validateReward(d, !reward);
  const set = <K extends keyof RewardDraft>(k: K, v: RewardDraft[K]) => setD((x) => ({ ...x, [k]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (Object.keys(errors).length > 0 || fileError) return;
    setBusy(true);
    setError(null);
    try {
      const base = { title: d.title.trim(), description: d.description, coinPrice: Number(d.coinPrice), active: d.active };
      const saved = reward
        ? await sendJson<AdminReward>(api, 'PATCH', `/rewards/${reward.id}`, base)
        : await sendJson<AdminReward>(api, 'POST', '/rewards', { ...base, stock: Number(d.stock) });
      if (file) {
        await sendJson(api, 'POST', `/rewards/${saved.id}/image`, {
          contentType: file.type,
          data: await toBase64(file),
        });
      }
      onDone();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const show = (k: string) => (submitted && errors[k] ? <p role="alert">{errors[k]}</p> : null);
  return (
    <form onSubmit={submit} aria-label={reward ? 'Edit reward' : 'Create reward'}>
      <h3>{reward ? 'Edit reward' : 'Create reward'}</h3>
      <label>
        Title
        <input value={d.title} onChange={(e) => set('title', e.target.value)} />
      </label>
      {show('title')}
      <label>
        Description
        <textarea value={d.description} onChange={(e) => set('description', e.target.value)} />
      </label>
      {show('description')}
      <label>
        Coin price
        <input inputMode="numeric" value={d.coinPrice} onChange={(e) => set('coinPrice', e.target.value)} />
      </label>
      {show('coinPrice')}
      {reward ? null : (
        <>
          <label>
            Stock
            <input inputMode="numeric" value={d.stock} onChange={(e) => set('stock', e.target.value)} />
          </label>
          {show('stock')}
        </>
      )}
      <label>
        <input type="checkbox" checked={d.active} onChange={(e) => set('active', e.target.checked)} />
        Active
      </label>
      <label>
        Image (PNG, JPEG or WebP, up to 2 MB)
        <input
          type="file"
          accept={IMAGE_TYPES.join(',')}
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            setFileError(f ? validateImage(f) : null);
            setFile(f && !validateImage(f) ? f : null);
          }}
        />
      </label>
      {fileError ? <p role="alert">{fileError}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      <button type="button" onClick={onCancel} disabled={busy}>
        Cancel
      </button>
      <button type="submit" disabled={busy}>
        {reward ? 'Save changes' : 'Create reward'}
      </button>
    </form>
  );
}

type Mode =
  | { kind: 'create' }
  | { kind: 'edit'; reward: AdminReward }
  | { kind: 'stock'; reward: AdminReward }
  | { kind: 'deactivate'; reward: AdminReward }
  | null;

export function Rewards() {
  const { api, can } = useAuth();
  const [page, setPage] = useState(1);
  const [mode, setMode] = useState<Mode>(null);
  const manage = can('reward:manage');
  const { data, error, loading, reload } = useApiData<Page>(`/rewards?${toQuery({ page, pageSize: PAGE_SIZE })}`);
  const close = () => setMode(null);
  const done = () => {
    close();
    reload();
  };

  const stockValidate = (reasonText: string) => reasonError(reasonText);
  return (
    <section>
      <h2>Rewards</h2>
      <p className="page-sub">Create rewards, manage stock and keep the marketplace fresh.</p>
      {manage ? (
        <button type="button" onClick={() => setMode({ kind: 'create' })}>
          Create reward
        </button>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      {loading && !data ? <p className="loading">Loading…</p> : null}
      {data && data.items.length === 0 ? <EmptyState message={NO_REWARDS_MESSAGE} /> : null}
      {data && data.items.length > 0 ? (
        <>
          <table>
            <thead>
              <tr>
                <th>Title</th>
                <th>Price</th>
                <th>Stock</th>
                <th>Status</th>
                <th>Redemptions</th>
                {manage ? <th>Actions</th> : null}
              </tr>
            </thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={r.id}>
                  <td>{r.title}</td>
                  <td>{r.coinPrice}</td>
                  <td>{r.stock}</td>
                  <td>
                    <Badge value={r.active ? 'active' : 'inactive'} label={r.active ? 'Active' : 'Inactive'} />
                  </td>
                  <td>{r.redemptionCount}</td>
                  {manage ? (
                    <td>
                      <button type="button" onClick={() => setMode({ kind: 'edit', reward: r })}>
                        Edit
                      </button>
                      <button type="button" onClick={() => setMode({ kind: 'stock', reward: r })}>
                        Set stock
                      </button>
                      {r.active ? (
                        <button type="button" onClick={() => setMode({ kind: 'deactivate', reward: r })}>
                          Deactivate
                        </button>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      ) : null}
      {manage && mode?.kind === 'create' ? <RewardForm reward={null} onDone={done} onCancel={close} /> : null}
      {manage && mode?.kind === 'edit' ? <RewardForm key={mode.reward.id} reward={mode.reward} onDone={done} onCancel={close} /> : null}
      {manage && mode?.kind === 'stock' ? (
        <StockForm key={mode.reward.id} reward={mode.reward} validateReason={stockValidate} onDone={done} onCancel={close} api={api} />
      ) : null}
      {manage && mode?.kind === 'deactivate' ? (
        <DeactivateConfirm reward={mode.reward} onDone={done} onCancel={close} />
      ) : null}
    </section>
  );
}

function DeactivateConfirm({ reward, onDone, onCancel }: { reward: AdminReward; onDone: () => void; onCancel: () => void }) {
  const { api } = useAuth();
  return (
    <TextConfirm
      title="Deactivate reward?"
      fieldLabel="Type the reward title to confirm"
      validate={(t) => (t === reward.title ? null : 'Title does not match.')}
      summary={[{ label: 'Reward', value: reward.title }]}
      confirmLabel="Deactivate"
      onSubmit={async () => {
        await sendJson(api, 'POST', `/rewards/${reward.id}/deactivate`);
        onDone();
      }}
      onCancel={onCancel}
    />
  );
}

function StockForm({
  reward,
  validateReason,
  onDone,
  onCancel,
  api,
}: {
  reward: AdminReward;
  validateReason: (t: string) => string | null;
  onDone: () => void;
  onCancel: () => void;
  api: ReturnType<typeof useAuth>['api'];
}) {
  const [stock, setStock] = useState(String(reward.stock));
  const [confirmed, setConfirmed] = useState(false);
  const stockOk = isNonNegInt(stock) && Number.isSafeInteger(Number(stock));
  if (!confirmed) {
    return (
      <form
        aria-label="Set stock"
        onSubmit={(e) => {
          e.preventDefault();
          if (stockOk) setConfirmed(true);
        }}
      >
        <h3>Set stock for {reward.title}</h3>
        <label>
          New stock
          <input inputMode="numeric" value={stock} onChange={(e) => setStock(e.target.value)} />
        </label>
        {stockOk ? null : <p role="alert">Stock must be a whole number, 0 or more.</p>}
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" disabled={!stockOk}>
          Continue
        </button>
      </form>
    );
  }
  return (
    <TextConfirm
      title="Set stock?"
      fieldLabel="Reason"
      validate={validateReason}
      summary={[
        { label: 'Reward', value: reward.title },
        { label: 'Stock', value: `${reward.stock} → ${Number(stock)}` },
      ]}
      confirmLabel="Set stock"
      onSubmit={async (reason) => {
        await sendJson(api, 'PUT', `/rewards/${reward.id}/stock`, { stock: Number(stock), reason });
        onDone();
      }}
      onCancel={onCancel}
    />
  );
}
