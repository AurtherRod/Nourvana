import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { AdminUser } from '@fitbro/shared';
import { useAuth } from '../auth/AuthContext.js';
import { Badge } from '../components/Badge.js';
import { EmptyState } from '../components/EmptyState.js';
import { Pager } from '../components/Pager.js';
import { toQuery, useApiData } from '../components/useApiData.js';
import { errMsg } from '../components/sendJson.js';

interface Filters {
  search: string;
  status: string;
  role: string;
  registeredFrom: string;
  registeredTo: string;
  sortBy: 'createdAt' | 'lifetimeCoinsEarned' | 'balance';
  sortDir: 'asc' | 'desc';
}
const INITIAL: Filters = {
  search: '',
  status: '',
  role: '',
  registeredFrom: '',
  registeredTo: '',
  sortBy: 'createdAt',
  sortDir: 'desc',
};
const PAGE_SIZE = 25;

export const NO_USERS_MESSAGE = 'No users match your search or filters.';

interface UserPage {
  items: AdminUser[];
  page: number;
  pageSize: number;
  total: number;
}

export function UserList() {
  const { api, can } = useAuth();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Filters>(INITIAL);
  const [applied, setApplied] = useState<Filters>(INITIAL);
  const [page, setPage] = useState(1);

  const query = toQuery({
    page,
    pageSize: PAGE_SIZE,
    search: applied.search.trim(),
    status: applied.status,
    role: applied.role,
    registeredFrom: applied.registeredFrom ? `${applied.registeredFrom}T00:00:00.000Z` : undefined,
    registeredTo: applied.registeredTo ? `${applied.registeredTo}T23:59:59.999Z` : undefined,
    sortBy: applied.sortBy,
    sortDir: applied.sortDir,
  });
  const exportCsv = async () => {
    setExporting(true);
    setExportError(null);
    try {
      // Same filters as the list, minus paging (the API pages internally).
      const params = new URLSearchParams(query);
      params.delete('page');
      params.delete('pageSize');
      const res = await api.request(`/users/export?${params.toString()}`);
      if (!res.ok) {
        let msg = `Export failed with status ${res.status}.`;
        try {
          const body = (await res.json()) as { error?: { message?: string }; message?: string };
          msg = body.error?.message ?? body.message ?? msg;
        } catch {
          // keep default message
        }
        throw new Error(msg);
      }
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = 'users.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setExportError(errMsg(e));
    } finally {
      setExporting(false);
    }
  };
  const { data, error, loading } = useApiData<UserPage>(`/users?${query}`);

  const set = <K extends keyof Filters>(key: K, value: Filters[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setApplied(draft);
    setPage(1);
  };

  return (
    <section>
      <h2>Members</h2>
      <p className="page-sub">Search, filter and manage every Nourvana Club member.</p>
      <form onSubmit={submit} aria-label="User filters">
        <label>
          Search
          <input type="search" value={draft.search} onChange={(e) => set('search', e.target.value)} maxLength={200} />
        </label>
        <label>
          Status
          <select value={draft.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">Any</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
            <option value="banned">Banned</option>
          </select>
        </label>
        <label>
          Role
          <select value={draft.role} onChange={(e) => set('role', e.target.value)}>
            <option value="">Any</option>
            <option value="user">User</option>
            <option value="support">Support</option>
            <option value="admin">Admin</option>
            <option value="super_admin">Super admin</option>
          </select>
        </label>
        <label>
          Registered from
          <input type="date" value={draft.registeredFrom} onChange={(e) => set('registeredFrom', e.target.value)} />
        </label>
        <label>
          Registered to
          <input type="date" value={draft.registeredTo} onChange={(e) => set('registeredTo', e.target.value)} />
        </label>
        <label>
          Sort by
          <select value={draft.sortBy} onChange={(e) => set('sortBy', e.target.value as Filters['sortBy'])}>
            <option value="createdAt">Registration date</option>
            <option value="lifetimeCoinsEarned">Lifetime points</option>
            <option value="balance">Balance</option>
          </select>
        </label>
        <label>
          Direction
          <select value={draft.sortDir} onChange={(e) => set('sortDir', e.target.value as Filters['sortDir'])}>
            <option value="desc">Descending</option>
            <option value="asc">Ascending</option>
          </select>
        </label>
        <button type="submit">Apply</button>
      </form>
      {can('user:export_csv') ? (
        <button type="button" onClick={() => void exportCsv()} disabled={exporting}>
          {exporting ? 'Exporting…' : 'Export CSV'}
        </button>
      ) : null}
      {exportError ? <p role="alert">{exportError}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {loading && !data ? <p className="loading">Loading…</p> : null}
      {data && data.items.length === 0 ? <EmptyState message={NO_USERS_MESSAGE} /> : null}
      {data && data.items.length > 0 ? (
        <>
          <table>
            <thead>
              <tr>
                <th>Email</th>
                <th>Name</th>
                <th>Role</th>
                <th>Status</th>
                <th>Registered</th>
                <th>Lifetime points</th>
                <th>Balance</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((u) => (
                <tr key={u.id}>
                  <td>
                    <Link to={`/users/${u.id}`}>{u.email}</Link>
                  </td>
                  <td>{u.displayName}</td>
                  <td>
                    <Badge value={u.role} />
                  </td>
                  <td>
                    <Badge value={u.status} />
                  </td>
                  <td>{u.createdAt.slice(0, 10)}</td>
                  <td>{u.lifetimeCoinsEarned}</td>
                  <td>{u.balance}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      ) : null}
    </section>
  );
}
