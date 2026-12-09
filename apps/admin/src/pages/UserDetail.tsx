import { Badge } from '../components/Badge.js';
import { Icon } from '../components/Icon.js';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { REWARD_CATEGORY_LABELS, TIER_LABELS, type AdminMember, type AdminUserDetail, type Redemption, type StepRecord, type Transaction } from '@fitbro/shared';
import { useAuth } from '../auth/AuthContext.js';
import { ConfirmDialog } from '../components/ConfirmDialog.js';
import { EmptyState } from '../components/EmptyState.js';
import { Pager } from '../components/Pager.js';
import { TextConfirm } from '../components/TextConfirm.js';
import { errMsg, sendJson } from '../components/sendJson.js';
import { toQuery, useApiData } from '../components/useApiData.js';

export const REASON_MIN = 5;
export const REASON_MAX = 500;
const PAGE_SIZE = 20;

export const reasonError = (reason: string): string | null =>
  reason.length < REASON_MIN || reason.length > REASON_MAX
    ? `Reason must be ${REASON_MIN} to ${REASON_MAX} characters.`
    : null;

type StatusAction = 'suspend' | 'unsuspend' | 'ban' | 'unban';

/** Status actions that make sense for the user's current status. */
export function statusActionsFor(status: AdminUserDetail['status']): StatusAction[] {
  if (status === 'active') return ['suspend', 'ban'];
  if (status === 'suspended') return ['unsuspend', 'ban'];
  return ['unban'];
}


interface Paged<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

function PagedSection<T>({
  title,
  basePath,
  extra,
  empty,
  head,
  row,
  filters,
}: {
  title: string;
  basePath: string;
  extra?: Record<string, string | undefined>;
  empty: string;
  head: string[];
  row: (item: T) => ReactNode[];
  filters?: ReactNode;
}) {
  const [page, setPage] = useState(1);
  const { data, error, loading } = useApiData<Paged<T>>(
    `${basePath}?${toQuery({ page, pageSize: PAGE_SIZE, ...extra })}`,
  );
  return (
    <section aria-label={title}>
      <h3>{title}</h3>
      {filters}
      {error ? <p role="alert">{error}</p> : null}
      {loading && !data ? <p className="loading">Loading…</p> : null}
      {data && data.items.length === 0 ? <EmptyState message={empty} /> : null}
      {data && data.items.length > 0 ? (
        <>
          <table>
            <thead>
              <tr>
                {head.map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.items.map((item, i) => (
                <tr key={(item as { id?: string }).id ?? i}>
                  {row(item).map((cell, j) => (
                    <td key={j}>{cell}</td>
                  ))}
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

function StepRecordsSection({ base }: { base: string }) {
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  return (
    <PagedSection<StepRecord>
      key={`${status}|${from}|${to}`}
      title="Step records"
      basePath={`${base}/step-records`}
      extra={{
        status: status || undefined,
        from: from ? `${from}T00:00:00.000Z` : undefined,
        to: to ? `${to}T23:59:59.999Z` : undefined,
      }}
      empty="No step records found."
      head={['Start', 'End', 'Steps', 'Source', 'Device', 'Status', 'Reason']}
      row={(r) => [r.startTime, r.endTime, r.steps, r.dataSource, r.deviceId, r.status, r.reasonCode ?? '—']}
      filters={
        <div>
          <label>
            Step status
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Any</option>
              <option value="accepted">Accepted</option>
              <option value="rejected">Rejected</option>
              <option value="flagged">Flagged</option>
            </select>
          </label>
          <label>
            Steps from
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label>
            Steps to
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
      }
    />
  );
}

interface Device {
  deviceId: string | null;
  platform: string | null;
  lastSyncAt: string | null;
  hasDeviceToken: boolean;
}

function DevicesSection({ base }: { base: string }) {
  const { data, error } = useApiData<{ items: Device[] }>(`${base}/devices`);
  return (
    <section aria-label="Devices">
      <h3>Devices</h3>
      {error ? <p role="alert">{error}</p> : null}
      {data && data.items.length === 0 ? <EmptyState message="No devices found." /> : null}
      {data && data.items.length > 0 ? (
        <table>
          <thead>
            <tr>
              <th>Device</th>
              <th>Platform</th>
              <th>Last sync</th>
              <th>Device token</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((d, i) => (
              <tr key={d.deviceId ?? `none-${i}`}>
                <td>{d.deviceId ?? '—'}</td>
                <td>{d.platform ?? '—'}</td>
                <td>{d.lastSyncAt ?? '—'}</td>
                <td>{d.hasDeviceToken ? 'Yes' : 'No'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

function ProfileSection({ user, onChanged }: { user: AdminUserDetail; onChanged: () => void }) {
  const { api, can } = useAuth();
  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState(user.displayName);
  const [email, setEmail] = useState(user.email);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [pending, setPending] = useState<StatusAction | null>(null);
  const [reason, setReason] = useState('');
  const [statusError, setStatusError] = useState<string | null>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const body: { displayName?: string; email?: string } = {};
    if (displayName !== user.displayName) body.displayName = displayName;
    if (email !== user.email) body.email = email;
    if (Object.keys(body).length === 0) {
      setEditing(false);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.json(`/users/${user.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      setEditing(false);
      onChanged();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const submitStatus = async () => {
    if (!pending) return;
    setBusy(true);
    setStatusError(null);
    try {
      await api.json(`/users/${user.id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: pending, reason }),
      });
      setPending(null);
      setReason('');
      onChanged();
    } catch (err) {
      setStatusError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const actions = statusActionsFor(user.status).filter((a) =>
    a === 'unban' ? can('user:lift_ban') : can('user:change_status'),
  );
  const reasonProblem = reasonError(reason);

  return (
    <section aria-label="Profile">
      <h3>Profile</h3>
      {editing ? (
        <form onSubmit={(e) => void save(e)}>
          <label>
            Display name
            <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </label>
          <label>
            Email
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          {error ? <p role="alert">{error}</p> : null}
          <button type="submit" disabled={busy}>
            Save
          </button>
          <button type="button" onClick={() => setEditing(false)} disabled={busy}>
            Cancel
          </button>
        </form>
      ) : (
        <dl>
          <dt>Email</dt>
          <dd>{user.email}</dd>
          <dt>Display name</dt>
          <dd>{user.displayName}</dd>
          <dt>Role</dt>
          <dd>{user.role}</dd>
          <dt>Status</dt>
          <dd>{user.status}</dd>
          <dt>Registered</dt>
          <dd>{user.createdAt}</dd>
          <dt>Lifetime steps</dt>
          <dd>{user.lifetimeSteps}</dd>
        </dl>
      )}
      {can('user:edit') && !editing ? (
        <button type="button" onClick={() => setEditing(true)}>
          Edit profile
        </button>
      ) : null}
      {actions.length > 0 ? (
        <div aria-label="Status actions">
          {actions.map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => {
                setPending(a);
                setReason('');
                setStatusError(null);
              }}
            >
              {a[0]!.toUpperCase() + a.slice(1)}
            </button>
          ))}
        </div>
      ) : null}
      {pending ? (
        <form
          aria-label={`${pending} user`}
          onSubmit={(e) => {
            e.preventDefault();
            if (!reasonProblem) void submitStatus();
          }}
        >
          <label>
            Reason ({REASON_MIN}-{REASON_MAX} characters)
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          {reason && reasonProblem ? <p role="alert">{reasonProblem}</p> : null}
          {statusError ? <p role="alert">{statusError}</p> : null}
          <button type="submit" disabled={busy || reasonProblem !== null}>
            Confirm {pending}
          </button>
          <button type="button" onClick={() => setPending(null)} disabled={busy}>
            Cancel
          </button>
        </form>
      ) : null}
    </section>
  );
}

function WalletSection({ user, onChanged }: { user: AdminUserDetail; onChanged: () => void }) {
  const { api, can } = useAuth();
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const n = Number(amount);
  const amountValid = amount.trim() !== '' && Number.isInteger(n) && n !== 0;
  const reasonProblem = reasonError(reason);
  const formValid = amountValid && reasonProblem === null;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      // A fresh key per submission attempt; the server de-duplicates replays of the same key.
      await api.json(`/users/${user.id}/adjustments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: n, reason, idempotencyKey: crypto.randomUUID() }),
      });
      setConfirming(false);
      setAmount('');
      setReason('');
      onChanged();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Wallet">
      <h3>Wallet</h3>
      <div className="kpis">
        <div className="kpi">
          <div className="kpi-top">
            <div>Balance</div>
            <div className="kpi-icon tone-coral">
              <Icon name="coins" />
            </div>
          </div>
          <strong>{user.balance.toLocaleString("en-US")}</strong>
        </div>
        <div className="kpi">
          <div className="kpi-top">
            <div>Lifetime points earned</div>
            <div className="kpi-icon tone-amber">
              <Icon name="trophy" />
            </div>
          </div>
          <strong>{user.lifetimeCoinsEarned.toLocaleString("en-US")}</strong>
        </div>
      </div>
      {can('user:adjust_coins') ? (
        <form
          aria-label="Coin adjustment"
          onSubmit={(e) => {
            e.preventDefault();
            if (formValid) setConfirming(true);
          }}
        >
          <label>
            Amount (negative to deduct)
            <input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <label>
            Adjustment reason ({REASON_MIN}-{REASON_MAX} characters)
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          {amount && !amountValid ? <p role="alert">Amount must be a non-zero whole number.</p> : null}
          {reason && reasonProblem ? <p role="alert">{reasonProblem}</p> : null}
          <button type="submit" disabled={!formValid}>
            Review adjustment
          </button>
        </form>
      ) : null}
      {confirming ? (
        <ConfirmDialog
          title="Confirm coin adjustment"
          summary={[
            { label: 'User', value: `${user.displayName} (${user.email})` },
            { label: 'Amount', value: `${n > 0 ? '+' : ''}${n} points` },
            { label: 'Reason', value: reason },
          ]}
          confirmLabel="Apply adjustment"
          busy={busy}
          error={error}
          onConfirm={() => void submit()}
          onCancel={() => setConfirming(false)}
        />
      ) : null}
    </section>
  );
}

const ROLE_OPTIONS = ['user', 'support', 'admin', 'super_admin'] as const;

/** Super_Admin-only role assignment (14.7). Changing to the current role is not offered. */
export function RoleSection({ user, onChanged }: { user: AdminUserDetail; onChanged: () => void }) {
  const { api, can, user: me } = useAuth();
  const [role, setRole] = useState<string>(user.role);
  const [confirming, setConfirming] = useState(false);
  if (!can('user:assign_role') || me?.id === user.id) return null;
  return (
    <section aria-label="Role">
      <h3>Role</h3>
      {confirming ? (
        <TextConfirm
          title="Confirm role change"
          fieldLabel="Reason"
          validate={reasonError}
          summary={[
            { label: 'User', value: `${user.displayName} (${user.email})` },
            { label: 'Role', value: `${user.role} → ${role}` },
          ]}
          confirmLabel="Change role"
          onCancel={() => setConfirming(false)}
          onSubmit={async (reason) => {
            await sendJson(api, 'PUT', `/users/${user.id}/role`, { role, reason });
            setConfirming(false);
            onChanged();
          }}
        />
      ) : (
        <form
          aria-label="Role assignment"
          onSubmit={(e) => {
            e.preventDefault();
            if (role !== user.role) setConfirming(true);
          }}
        >
          <label>
            New role
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              {ROLE_OPTIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={role === user.role}>
            Change role
          </button>
        </form>
      )}
    </section>
  );
}

/** Super_Admin-only deletion; the Administrator types the user's email to confirm (26.5). */
export function DeleteSection({ user, onDeleted }: { user: AdminUserDetail; onDeleted: () => void }) {
  const { api, can } = useAuth();
  const [open, setOpen] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!can('user:delete')) return null;
  const holdsRole = user.role !== 'user';
  const emailOk = confirmEmail.trim().toLowerCase() === user.email.toLowerCase();
  const reasonProblem = reasonError(reason);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await sendJson(api, 'POST', `/users/${user.id}/delete`, { confirmEmail: confirmEmail.trim(), reason });
      onDeleted();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-label="Delete user">
      <h3>Delete user</h3>
      {holdsRole ? <p>Remove this account’s Administrator Role before deleting it.</p> : null}
      {!open ? (
        <button type="button" disabled={holdsRole} onClick={() => setOpen(true)}>
          Delete user
        </button>
      ) : (
        <form
          aria-label="Confirm user deletion"
          onSubmit={(e) => {
            e.preventDefault();
            if (emailOk && !reasonProblem) void submit();
          }}
        >
          <p>This permanently anonymizes the account and cannot be undone.</p>
          <label>
            Type {user.email} to confirm
            <input value={confirmEmail} onChange={(e) => setConfirmEmail(e.target.value)} />
          </label>
          <label>
            Deletion reason ({REASON_MIN}-{REASON_MAX} characters)
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          {reason && reasonProblem ? <p role="alert">{reasonProblem}</p> : null}
          {error ? <p role="alert">{error}</p> : null}
          <button type="submit" disabled={busy || !emailOk || reasonProblem !== null}>
            Permanently delete
          </button>
          <button type="button" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </button>
        </form>
      )}
    </section>
  );
}

const BMI_LABELS = { underweight: 'Underweight', healthy: 'Healthy', overweight: 'Overweight', obese: 'Obese' } as const;
const LANG_LABELS = { en: 'English', hi: 'Hindi', bn: 'Bengali' } as const;
const SEX_LABELS = { male: 'Male', female: 'Female', other: 'Other', prefer_not_to_say: 'Prefer not to say' } as const;

/** Nourvana membership: tier, health details, categories and the consent record. */
function MemberSection({ base }: { base: string }) {
  const { data: m, error } = useApiData<AdminMember>(`${base}/member`);
  if (error) return <p role="alert">{error}</p>;
  if (!m?.consent) return null;
  const d = m.details;
  return (
    <section aria-label="Club membership">
      <h3>Club membership</h3>
      <div className="member-grid">
        <div>
          <span>Tier</span>
          <strong>
            <span className={`tier-pill tier-${m.tier}`}>{TIER_LABELS[m.tier]}</span>
          </strong>
        </div>
        <div>
          <span>Lifetime points</span>
          <strong>{m.lifetimePoints.toLocaleString('en-IN')}</strong>
        </div>
        <div>
          <span>Streak</span>
          <strong>{m.streakDays} days</strong>
        </div>
        <div>
          <span>BMI</span>
          <strong>{m.bmi ? `${m.bmi.value.toFixed(1)} · ${BMI_LABELS[m.bmi.category]}` : '–'}</strong>
        </div>
        <div>
          <span>Setup</span>
          <strong>{m.setupComplete ? 'Complete' : 'In progress'}</strong>
        </div>
        <div>
          <span>App limit</span>
          <strong>{m.screenLimitMinutes ? `${Math.floor(m.screenLimitMinutes / 60)}h ${m.screenLimitMinutes % 60}m` : 'Not set'}</strong>
        </div>
        <div>
          <span>Body</span>
          <strong>{d ? `${SEX_LABELS[d.sex]} · ${d.heightCm} cm · ${d.weightKg} kg` : '–'}</strong>
        </div>
        <div>
          <span>Date of birth</span>
          <strong>{d?.dateOfBirth ?? '–'}</strong>
        </div>
        <div>
          <span>Location</span>
          <strong>{d ? `${d.city}, ${d.country}` : '–'}</strong>
        </div>
        <div>
          <span>Categories</span>
          <strong>{m.categories.map((c) => REWARD_CATEGORY_LABELS[c]).join(', ') || '–'}</strong>
        </div>
        <div>
          <span>Invite code</span>
          <strong>{m.inviteCode ? <code>{m.inviteCode}</code> : '–'}</strong>
        </div>
        <div>
          <span>Invited by</span>
          <strong>{m.invitedBy ?? '–'}</strong>
        </div>
      </div>
      {m.recentDays.length > 0 ? (
        <>
          <h3>Last 7 days</h3>
          <table aria-label="Recent days">
            <thead>
              <tr>
                <th>Day</th>
                <th>Measured steps</th>
                <th>GPS-verified</th>
                <th>Screen</th>
                <th>Points</th>
              </tr>
            </thead>
            <tbody>
              {m.recentDays.map((d) => (
                <tr key={d.date}>
                  <td>{d.date}</td>
                  <td>{d.steps.toLocaleString('en-IN')}</td>
                  <td>
                    {d.verifiedSteps.toLocaleString('en-IN')}
                    {d.steps > 0 ? ` (${Math.round((d.verifiedSteps / d.steps) * 100)}%)` : ''}
                  </td>
                  <td>{d.screenMinutes === null ? '–' : `${d.screenMinutes} min`}{d.untrusted ? ' · untrusted device' : ''}</td>
                  <td>{d.points.toLocaleString('en-IN')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
      <h3>Consent</h3>
      <div className="member-grid">
        <div>
          <span>Required</span>
          <strong>
            <Badge value={m.consent.required ? 'active' : 'inactive'} label={m.consent.required ? 'Given' : 'Not given'} />
          </strong>
        </div>
        <div>
          <span>Partner sharing</span>
          <strong>
            <Badge value={m.consent.partnerSharing ? 'active' : 'inactive'} label={m.consent.partnerSharing ? 'On' : 'Off'} />
          </strong>
        </div>
        <div>
          <span>Policy · language</span>
          <strong>
            {m.consent.policyVersion ?? '–'} · {LANG_LABELS[m.consent.language]}
          </strong>
        </div>
      </div>
      {m.consentLog.length > 0 ? (
        <table aria-label="Consent log">
          <thead>
            <tr>
              <th>Date</th>
              <th>Purpose</th>
              <th>Decision</th>
              <th>Policy</th>
              <th>Language</th>
            </tr>
          </thead>
          <tbody>
            {m.consentLog.map((c, i) => (
              <tr key={`${c.createdAt}-${c.purpose}-${i}`}>
                <td>{new Date(c.createdAt).toLocaleString('en-IN')}</td>
                <td>{c.purpose === 'required' ? 'Required' : 'Partner sharing'}</td>
                <td>
                  <Badge value={c.granted ? 'approved' : 'rejected'} label={c.granted ? 'Granted' : 'Withdrawn'} />
                </td>
                <td>{c.policyVersion}</td>
                <td>{LANG_LABELS[c.language]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

export function UserDetail() {
  const { id } = useParams<{ id: string }>();
  const base = `/users/${id ?? ''}`;
  const { data: user, error, loading, reload } = useApiData<AdminUserDetail>(id ? base : null);
  const [version, setVersion] = useState(0);
  const [deleted, setDeleted] = useState(false);
  const changed = () => {
    reload();
    setVersion((v) => v + 1);
  };

  if (error && !user) {
    return (
      <section>
        <p role="alert">{error}</p>
        <Link to="/users">Back to users</Link>
      </section>
    );
  }
  if (deleted) {
    return (
      <section>
        <p role="status">User deleted.</p>
        <Link to="/users">Back to users</Link>
      </section>
    );
  }
  if (!user) return <p>{loading ? 'Loading…' : null}</p>;

  return (
    <section>
      <p>
        <Link to="/users">← Back to members</Link>
      </p>
      <div className="profile-head">
        <div className="avatar avatar-lg">{(user.displayName || user.email || '?').slice(0, 2).toUpperCase()}</div>
        <div>
          <h2>{user.displayName}</h2>
          <div className="profile-meta">
            <span>{user.email}</span>
            <Badge value={user.role} />
            <Badge value={user.status} />
          </div>
        </div>
      </div>
      {user.role === 'user' ? <MemberSection key={`m-${version}`} base={base} /> : null}
      <ProfileSection key={`p-${user.status}|${user.displayName}|${user.email}`} user={user} onChanged={changed} />
      <WalletSection user={user} onChanged={changed} />
      <RoleSection key={`r-${user.role}`} user={user} onChanged={changed} />
      <DeleteSection user={user} onDeleted={() => setDeleted(true)} />
      <PagedSection<Transaction & { reason?: string | null }>
        key={`ledger-${version}`}
        title="Ledger"
        basePath={`${base}/transactions`}
        empty="No transactions found."
        head={['Date', 'Type', 'Amount', 'Reference', 'Reason']}
        row={(t) => [
          new Date(t.createdAt).toLocaleString(),
          <Badge key="type" value={t.type} />,
          <strong key="amt" className={t.amount < 0 ? 'neg' : 'pos'}>
            {t.amount > 0 ? `+${t.amount}` : t.amount}
          </strong>,
          t.reference ?? '—',
          t.reason ?? '—',
        ]}
      />
      <StepRecordsSection base={base} />
      <PagedSection<Redemption>
        title="Redemptions"
        basePath={`${base}/redemptions`}
        empty="No redemptions found."
        head={['Date', 'Reward', 'Price', 'Status']}
        row={(r) => [new Date(r.createdAt).toLocaleString(), r.rewardTitle, r.coinPrice, <Badge key="s" value={r.status} />]}
      />
      <DevicesSection base={base} />
    </section>
  );
}
