import { Fragment, useState, type FormEvent } from 'react';
import { EmptyState } from '../components/EmptyState.js';
import { Pager } from '../components/Pager.js';
import { toQuery, useApiData } from '../components/useApiData.js';

interface AuditEntry {
  id: string;
  adminId: string | null;
  actionType: string;
  targetType: string | null;
  targetId: string | null;
  reason: string | null;
  beforeValue: unknown;
  afterValue: unknown;
  createdAt: string;
}
interface AuditPage {
  items: AuditEntry[];
  page: number;
  pageSize: number;
  total: number;
}
interface Filters {
  adminId: string;
  actionType: string;
  targetType: string;
  from: string;
  to: string;
}
const INITIAL: Filters = { adminId: '', actionType: '', targetType: '', from: '', to: '' };
const PAGE_SIZE = 25;
export const NO_AUDIT_MESSAGE = 'No audit entries match the filters.';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const auditValue = (v: unknown): string => (v === null || v === undefined ? '—' : JSON.stringify(v, null, 2));

export function AuditLog() {
  const [draft, setDraft] = useState<Filters>(INITIAL);
  const [applied, setApplied] = useState<Filters>(INITIAL);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const adminIdBad = draft.adminId.trim() !== '' && !UUID_RE.test(draft.adminId.trim());
  const query = toQuery({
    page,
    pageSize: PAGE_SIZE,
    adminId: applied.adminId.trim(),
    actionType: applied.actionType.trim(),
    targetType: applied.targetType.trim(),
    from: applied.from ? `${applied.from}T00:00:00.000Z` : undefined,
    to: applied.to ? `${applied.to}T23:59:59.999Z` : undefined,
  });
  const { data, error, loading } = useApiData<AuditPage>(`/audit-log?${query}`);
  const set = <K extends keyof Filters>(k: K, v: string) => setDraft((d) => ({ ...d, [k]: v }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (adminIdBad) return;
    setApplied(draft);
    setPage(1);
  };
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  return (
    <section>
      <h2>Audit Log</h2>
      <p className="page-sub">Every administrative action, with before and after values.</p>
      <form onSubmit={submit} aria-label="Audit filters">
        <label>
          Admin ID
          <input value={draft.adminId} onChange={(e) => set('adminId', e.target.value)} />
        </label>
        {adminIdBad ? <p role="alert">Admin ID must be a UUID.</p> : null}
        <label>
          Action type
          <input value={draft.actionType} onChange={(e) => set('actionType', e.target.value)} maxLength={100} />
        </label>
        <label>
          Target type
          <input value={draft.targetType} onChange={(e) => set('targetType', e.target.value)} maxLength={100} />
        </label>
        <label>
          From
          <input type="date" value={draft.from} onChange={(e) => set('from', e.target.value)} />
        </label>
        <label>
          To
          <input type="date" value={draft.to} onChange={(e) => set('to', e.target.value)} />
        </label>
        <button type="submit" disabled={adminIdBad}>
          Apply
        </button>
      </form>
      {error ? <p role="alert">{error}</p> : null}
      {loading && !data ? <p className="loading">Loading…</p> : null}
      {data && data.items.length === 0 ? <EmptyState message={NO_AUDIT_MESSAGE} /> : null}
      {data && data.items.length > 0 ? (
        <>
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Admin</th>
                <th>Action</th>
                <th>Target</th>
                <th>Reason</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((e) => {
                const expanded = open.has(e.id);
                return (
                  <Fragment key={e.id}>
                    <tr>
                      <td>{e.createdAt}</td>
                      <td>{e.adminId ?? '—'}</td>
                      <td>{e.actionType}</td>
                      <td>{e.targetType ? `${e.targetType}${e.targetId ? ` ${e.targetId}` : ''}` : '—'}</td>
                      <td>{e.reason ?? '—'}</td>
                      <td>
                        <button type="button" aria-expanded={expanded} onClick={() => toggle(e.id)}>
                          {expanded ? 'Hide' : 'Show'} before/after
                        </button>
                      </td>
                    </tr>
                    {expanded ? (
                      <tr>
                        <td colSpan={6}>
                          <div>
                            Before: <pre>{auditValue(e.beforeValue)}</pre>
                          </div>
                          <div>
                            After: <pre>{auditValue(e.afterValue)}</pre>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      ) : null}
    </section>
  );
}
