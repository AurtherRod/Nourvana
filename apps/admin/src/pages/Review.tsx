import { Badge } from '../components/Badge.js';
import { useState } from 'react';
import { useAuth } from '../auth/AuthContext.js';
import { EmptyState } from '../components/EmptyState.js';
import { Pager } from '../components/Pager.js';
import { sendJson } from '../components/sendJson.js';
import { TextConfirm } from '../components/TextConfirm.js';
import { toQuery, useApiData } from '../components/useApiData.js';
import { reasonError } from './UserDetail.js';

interface Item {
  id: string;
  kind: 'step_record' | 'suspension';
  userId: string;
  reasonCode: string | null;
  createdAt: string;
}
interface Queue {
  items: Item[];
  page: number;
  pageSize: number;
  total: number;
}
type Choice = 'approve' | 'reject' | 'lift' | 'confirm';

const PAGE_SIZE = 25;
export const NO_REVIEW_MESSAGE = 'Nothing is waiting for review.';

const LABEL: Record<Choice, string> = {
  approve: 'Approve',
  reject: 'Reject',
  lift: 'Lift suspension',
  confirm: 'Confirm suspension',
};

/** Actions available for a queue item for the given permissions. */
export function reviewActionsFor(kind: Item['kind'], canResolve: boolean, canLift: boolean): Choice[] {
  if (kind === 'step_record') return canResolve ? ['approve', 'reject'] : [];
  return canLift ? ['lift', 'confirm'] : [];
}

export function Review() {
  const { api, can } = useAuth();
  const [page, setPage] = useState(1);
  const [active, setActive] = useState<{ item: Item; choice: Choice } | null>(null);
  const { data, error, loading, reload } = useApiData<Queue>(`/review-queue?${toQuery({ page, pageSize: PAGE_SIZE })}`);

  const submit = async (reason: string) => {
    if (!active) return;
    const { item, choice } = active;
    if (item.kind === 'step_record') {
      await sendJson(api, 'POST', `/review-queue/step-records/${item.id}/decision`, { decision: choice, reason });
    } else {
      await sendJson(api, 'POST', `/review-queue/suspensions/${item.id}/decision`, { decision: choice, reason });
    }
    setActive(null);
    reload();
  };

  return (
    <section>
      <h2>Review</h2>
      <p className="page-sub">Flagged step records and automatic suspensions waiting for a decision, oldest first.</p>
      {error ? <p role="alert">{error}</p> : null}
      {loading && !data ? <p className="loading">Loading…</p> : null}
      {data && data.items.length === 0 ? <EmptyState message={NO_REVIEW_MESSAGE} /> : null}
      {data && data.items.length > 0 ? (
        <>
          <table>
            <thead>
              <tr>
                <th>Type</th>
                <th>User</th>
                <th>Reason code</th>
                <th>Created</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={`${item.kind}-${item.id}`}>
                  <td>
                    <Badge
                      value={item.kind === 'step_record' ? 'flagged' : 'suspended'}
                      label={item.kind === 'step_record' ? 'Flagged step record' : 'Automatic suspension'}
                    />
                  </td>
                  <td>{item.userId}</td>
                  <td>{item.reasonCode ? <code>{item.reasonCode}</code> : '—'}</td>
                  <td>{new Date(item.createdAt).toLocaleString()}</td>
                  <td>
                    {reviewActionsFor(item.kind, can('review:resolve'), can('review:lift_suspension')).map((c) => (
                      <button key={c} type="button" onClick={() => setActive({ item, choice: c })}>
                        {LABEL[c]}
                      </button>
                    ))}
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
          key={`${active.item.id}-${active.choice}`}
          title={`${LABEL[active.choice]}?`}
          fieldLabel="Reason"
          validate={reasonError}
          summary={[
            { label: 'Item', value: active.item.id },
            { label: 'User', value: active.item.userId },
          ]}
          confirmLabel={LABEL[active.choice]}
          onSubmit={submit}
          onCancel={() => setActive(null)}
        />
      ) : null}
    </section>
  );
}
