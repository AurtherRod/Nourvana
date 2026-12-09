import type { WaitlistEntry } from '@fitbro/shared';
import { useState } from 'react';
import { useAuth } from '../auth/AuthContext.js';
import { Badge } from '../components/Badge.js';
import { ConfirmDialog } from '../components/ConfirmDialog.js';
import { EmptyState } from '../components/EmptyState.js';
import { Pager } from '../components/Pager.js';
import { errMsg, sendJson } from '../components/sendJson.js';
import { toQuery, useApiData } from '../components/useApiData.js';

interface Page {
  items: WaitlistEntry[];
  page: number;
  pageSize: number;
  total: number;
}
export const NO_WAITLIST_MESSAGE = 'Nobody is waiting right now.';
export const DEFAULT_BATCH = 25;
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '–');

/** Waitlist: approve the oldest entries as a weekly batch, or pick individual people. */
export function Waitlist() {
  const { api, can } = useAuth();
  const manage = can('waitlist:approve');
  const [status, setStatus] = useState<'pending' | 'approved' | ''>('pending');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [batch, setBatch] = useState(String(DEFAULT_BATCH));
  const [confirm, setConfirm] = useState<{ kind: 'batch'; n: number } | { kind: 'selected'; ids: string[] } | null>(null);
  const [result, setResult] = useState<WaitlistEntry[] | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const { data, error, loading, reload } = useApiData<Page>(`/waitlist?${toQuery({ status, page, pageSize: 25 })}`);
  const batchN = Number(batch);
  const batchOk = Number.isInteger(batchN) && batchN >= 1 && batchN <= 500;

  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const approve = async () => {
    if (!confirm) return;
    setActionError(null);
    try {
      const body = confirm.kind === 'batch' ? { oldest: confirm.n } : { ids: confirm.ids };
      const res = await sendJson<{ approved: WaitlistEntry[] }>(api, 'POST', '/waitlist/approve', body);
      setResult(res.approved);
      setSelected(new Set());
      reload();
    } catch (e) {
      setActionError(errMsg(e));
    } finally {
      setConfirm(null);
    }
  };

  return (
    <section>
      <h2>Waitlist</h2>
      <p className="page-sub">
        Approve new members in weekly batches. Each approval issues a single-use invite code to send with the store link.
      </p>
      <form aria-label="Waitlist filters" onSubmit={(e) => e.preventDefault()}>
        <label>
          Status
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as typeof status);
              setPage(1);
              setSelected(new Set());
            }}
          >
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="">All</option>
          </select>
        </label>
        {manage ? (
          <>
            <label>
              Batch size
              <input inputMode="numeric" value={batch} onChange={(e) => setBatch(e.target.value)} />
            </label>
            <button type="button" className="btn-primary" disabled={!batchOk} onClick={() => setConfirm({ kind: 'batch', n: batchN })}>
              Approve oldest {batchOk ? batchN : ''}
            </button>
            <button type="button" disabled={selected.size === 0} onClick={() => setConfirm({ kind: 'selected', ids: [...selected] })}>
              Approve selected ({selected.size})
            </button>
          </>
        ) : null}
      </form>
      {error ? <p role="alert">{error}</p> : null}
      {actionError ? <p role="alert">{actionError}</p> : null}
      {result ? (
        <section aria-label="Approved invites">
          <h3>{result.length === 0 ? 'Nobody was pending' : `Approved ${result.length}`}</h3>
          {result.length > 0 ? (
            <>
              <p className="page-sub">Email each person their invite code and the store link.</p>
              <pre>{result.map((r) => `${r.email}\t${r.inviteCode}`).join('\n')}</pre>
            </>
          ) : null}
          <div>
            <button type="button" onClick={() => setResult(null)}>
              Dismiss
            </button>
          </div>
        </section>
      ) : null}
      {loading && !data ? <p className="loading">Loading…</p> : null}
      {data && data.items.length === 0 ? <EmptyState message={NO_WAITLIST_MESSAGE} /> : null}
      {data && data.items.length > 0 ? (
        <>
          <table>
            <thead>
              <tr>
                {manage ? <th aria-label="Select" /> : null}
                <th>Email</th>
                <th>Status</th>
                <th>Joined</th>
                <th>Approved</th>
                <th>Invite code</th>
                <th>Used</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((w) => (
                <tr key={w.id}>
                  {manage ? (
                    <td>
                      {w.status === 'pending' ? (
                        <input type="checkbox" aria-label={`Select ${w.email}`} checked={selected.has(w.id)} onChange={() => toggle(w.id)} />
                      ) : null}
                    </td>
                  ) : null}
                  <td>{w.email}</td>
                  <td>
                    <Badge value={w.status} />
                  </td>
                  <td>{fmt(w.createdAt)}</td>
                  <td>{fmt(w.approvedAt)}</td>
                  <td>{w.inviteCode ? <code>{w.inviteCode}</code> : '–'}</td>
                  <td>{w.usedAt ? fmt(w.usedAt) : w.status === 'approved' ? 'Not yet' : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      ) : null}
      {confirm ? (
        <ConfirmDialog
          title={confirm.kind === 'batch' ? `Approve the ${confirm.n} oldest?` : `Approve ${confirm.ids.length} selected?`}
          summary={[{ label: 'Effect', value: 'Issues one single-use invite code per person' }]}
          confirmLabel="Approve"
          onConfirm={() => void approve()}
          onCancel={() => setConfirm(null)}
        />
      ) : null}
    </section>
  );
}
