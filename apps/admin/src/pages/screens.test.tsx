import { useEffect, type ReactNode } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '../auth/AuthContext.js';
import { Redemptions, redemptionActionsFor } from './Redemptions.js';
import { Review, reviewActionsFor } from './Review.js';
import { validateImage, validateReward } from './Rewards.js';

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
const U = '11111111-1111-4111-8111-111111111111';
const session = { accessToken: 't', expiresIn: 900, user: { id: U, email: 'a@example.com', role: 'admin' } };

function LoggedIn({ children }: { children: ReactNode }) {
  const { user, login } = useAuth();
  useEffect(() => {
    void login({ email: 'a@example.com', password: 'password1' });
  }, [login]);
  return user ? <>{children}</> : null;
}

function renderAs(fetchImpl: unknown, ui: ReactNode) {
  const wrapped = vi.fn(async (url: string, init?: RequestInit) =>
    url.endsWith('/auth/login') ? json(session) : (fetchImpl as (u: string, i?: RequestInit) => Promise<Response>)(url, init),
  );
  render(
    <AuthProvider baseUrl="http://x/admin" fetchImpl={wrapped as unknown as typeof fetch} restoreSession={false}>
      <LoggedIn>{ui}</LoggedIn>
    </AuthProvider>,
  );
  return wrapped;
}
const page = (items: unknown[]) => ({ items, page: 1, pageSize: 25, total: items.length });

describe('helpers', () => {
  it('shows only valid actions', () => {
    expect(redemptionActionsFor('pending')).toEqual(['fulfill', 'fail']);
    expect(redemptionActionsFor('fulfilled')).toEqual([]);
    expect(redemptionActionsFor('refunded')).toEqual([]);
    expect(reviewActionsFor('suspension', true, false)).toEqual([]);
    expect(reviewActionsFor('suspension', true, true)).toEqual(['lift', 'confirm']);
    expect(reviewActionsFor('step_record', true, false)).toEqual(['approve', 'reject']);
  });
  it('validates rewards and images client-side', () => {
    const ok = { title: 'T', description: '', coinPrice: '5', stock: '0', active: true };
    expect(validateReward(ok, true)).toEqual({});
    expect(Object.keys(validateReward({ ...ok, title: 'x'.repeat(101), coinPrice: '0', stock: '-1' }, true)).sort()).toEqual([
      'coinPrice',
      'stock',
      'title',
    ]);
    expect(validateImage({ type: 'image/png', size: 2 * 1024 * 1024 })).toBeNull();
    expect(validateImage({ type: 'image/png', size: 2 * 1024 * 1024 + 1 })).not.toBeNull();
    expect(validateImage({ type: 'image/gif', size: 10 })).not.toBeNull();
  });
});

describe('Review page', () => {
  it('requires a valid reason, confirms, then posts the decision', async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? json({ id: U, decision: 'approved', reason: 'looks fine', coins: 3 })
        : json(page([{ id: U, kind: 'step_record', userId: U, status: 'flagged', reasonCode: 'RATE', createdAt: '2025-01-01T00:00:00.000Z' }])),
    );
    const wrapped = renderAs(fetchImpl, <Review />);
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Reason'), 'looks fine');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Approve' }));
    await waitFor(() => {
      const post = wrapped.mock.calls.find(([u, i]) => i?.method === 'POST' && u.includes('/decision'));
      expect(post?.[0]).toBe(`http://x/admin/review-queue/step-records/${U}/decision`);
      expect(JSON.parse(String(post?.[1]?.body))).toEqual({ decision: 'approve', reason: 'looks fine' });
    });
  });
});

describe('Redemptions page', () => {
  it('offers actions only for pending items', async () => {
    const row = (id: string, status: string) => ({
      id, userId: U, rewardId: U, rewardTitle: `R-${status}`, coinPrice: 5, status, fulfillmentDetails: null, createdAt: '2025-01-01T00:00:00.000Z',
    });
    const fetchImpl = vi.fn(async (url: string) =>
      url.includes('/rewards') ? json(page([])) : json(page([row(U, 'pending'), row('22222222-2222-4222-8222-222222222222', 'fulfilled')])),
    );
    renderAs(fetchImpl, <Redemptions />);
    await screen.findByText('R-pending');
    expect(screen.getAllByRole('button', { name: 'Fulfill' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Fail' })).toHaveLength(1);
  });
});
