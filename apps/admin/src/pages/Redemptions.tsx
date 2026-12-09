import { Badge } from '../components/Badge.js';
import { useState, type FormEvent } from 'react';
import type { Redemption, RedemptionStatus } from '@fitbro/shared';
import { useAuth } from '../auth/AuthContext.js';
import { EmptyState } from '../components/EmptyState.js';
import { Pager } from '../components/Pager.js';
import { sendJson } from '../components/sendJson.js';
import { TextConfirm } from '../components/TextConfirm.js';
import { toQuery, useApiData } from '../components/useApiData.js';
import { reasonError } from './UserDetail.js';

type AdminRedemption = Redemption & { userId: string };
interface Page {
  items: AdminRedemption[];
  page: number;
  pageSize: number;
  total: number;
}
interface RewardOption {
  id: string;
  title: string;
}

const PAGE_SIZE = 25;
export const NO_REDEMPTIONS_MESSAGE = 'No redemptions match your filters.';
export const VOUCHER_MAX = 2000;

/** Only pending redemptions can be fulfilled or failed. */
export const redemptionActionsFor = (status: RedemptionStatus): Array<'fulfill' | 'fail'> =>
  status === 'pending' ? ['fulfill', 'fail'] : [];

export const voucherError = (text: string): string | null =>
  text.trim().length === 0 || text.length > VOUCHER_MAX
    ? `Voucher details must be 1 to ${VOUCHER_MAX} characters.`
    : null;

interface Filters {
  status: string;
  rewardId: string;
  from: string;
  to: string;
}
const INITIAL: Filters = { status: '', rewardId: '', from: '', to: '' };

export function Redemptions() {
  const { api, can } = useAuth();
  const [draft, setDraft] = useState<Filters>(INITIAL);
  const [applied, setApplied] = useState<Filters>(INITIAL);
  const [page, setPage] = useState(1);
  const [active, setActive] = useState<{ item: AdminRedemption; action: 'fulfill' | 'fail' } | null>(null);
  const manage = can('redemption:manage');

  const query = toQuery({
    page,
    pageSize: PAGE_SIZE,
    status: applied.status,
    rewardId: applied.rewardId,
    from: applied.from ? `${applied.from}T00:00:00.000Z` : undefined,
    to: applied.to ? `${applied.to}T23:59:59.999Z` : undefined,
  });
  const { data, error, loading, reload } = useApiData<Page>(`/redemptions?${query}`);
  const rewards = useApiData<{ items: RewardOption[] }>(`/rewards?${toQuery({ page: 1, pageSize: 100 })}`);

  const apply = (e: FormEvent) => {
    e.preventDefault();
    setApplied(draft);
    setPage(1);
  };
  const set = (k: keyof Filters, v: string) => setDraft((d) => ({ ...d, [k]: v }));

  const submit = async (text: string) => {
    if (!active) return;
    const { item, action } = active;
    if (action === 'fulfill') {
      await sendJson(api, 'POST', `/redemptions/${item.id}/fulfill`, { fulfillmentDetails: { voucherCode: text.trim() } });
    } else {
      await sendJson(api, 'POST', `/redemptions/${item.id}/fail`, { reason: text });
    }
    setActive(null);
    reload();
  };

  return (
    <section>
      <h2>Redemptions</h2>
      <p className="page-sub">Fulfil vouchers or fail and refund redemptions.</p>
      <form onSubmit={apply} aria-label="Redemption filters">
        <label>
          Status
          <select value={draft.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">Any</option>
            <option value="pending">Pending</option>
            <option value="fulfilled">Fulfilled</option>
            <option value="failed">Failed</option>
          </select>
        </label>
        <label>
          Reward
          <select value={draft.rewardId} onChange={(e) => set('rewardId', e.target.value)}>
            <option value="">Any</option>
            {(rewards.data?.items ?? []).map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          From
          <input type="date" value={draft.from} onChange={(e) => set('from', e.target.value)} />
        </label>
        <label>
          To
          <input type="date" value={draft.to} onChange={(e) => set('to', e.target.value)} />
        </label>
        <button type="submit">Apply</button>
      </form>
      {error ? <p role="alert">{error}</p> : null}
      {loading && !data ? <p className="loading">Loading…</p> : null}
      {data && data.items.length === 0 ? <EmptyState message={NO_REDEMPTIONS_MESSAGE} /> : null}
      {data && data.items.length > 0 ? (
        <>
          <table>
            <thead>
              <tr>
                <th>Reward</th>
                <th>User</th>
                <th>Points</th>
                <th>Status</th>
                <th>Created</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={r.id}>
                  <td>{r.rewardTitle}</td>
                  <td>{r.userId}</td>
                  <td>{r.coinPrice}</td>
                  <td>
                    <Badge value={r.status} label={r.status === 'refunded' ? 'failed' : r.status} />
                  </td>
                  <td>{r.createdAt}</td>
                  <td>
                    {manage
                      ? redemptionActionsFor(r.status).map((a) => (
                          <button key={a} type="button" onClick={() => setActive({ item: r, action: a })}>
                            {a === 'fulfill' ? 'Fulfill' : 'Fail'}
                          </button>
                        ))
                      : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      ) : null}
      {active ? (
        <TextConfirm
          key={`${active.item.id}-${active.action}`}
          title={active.action === 'fulfill' ? 'Fulfill redemption?' : 'Fail redemption and refund?'}
          fieldLabel={active.action === 'fulfill' ? 'Voucher details' : 'Reason'}
          validate={active.action === 'fulfill' ? voucherError : reasonError}
          summary={[
            { label: 'Reward', value: active.item.rewardTitle },
            { label: 'User', value: active.item.userId },
            { label: 'Points', value: active.item.coinPrice },
          ]}
          confirmLabel={active.action === 'fulfill' ? 'Fulfill' : 'Fail and refund'}
          onSubmit={submit}
          onCancel={() => setActive(null)}
        />
      ) : null}
    </section>
  );
}
