import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthContext.js';
import { Overview } from './Overview.js';

const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('Overview', () => {
  it('renders metrics and refreshes on the injected interval', async () => {
    const fetchImpl = vi.fn(async (url: string) =>
      url.includes('/trends')
        ? json({ days: [{ date: '2025-01-01', newUsers: 1, dailyActiveUsers: 2, acceptedSteps: 3, coinsIssued: 4, coinsRedeemed: 5 }] })
        : json({ totalUsers: 12, dailyActiveUsers: 3, acceptedStepsToday: 100, totalCoinsIssued: 5, totalCoinsRedeemed: 1, pendingRedemptions: 2, reviewQueueCount: 4 }),
    );
    render(
      <AuthProvider baseUrl="http://x/admin" fetchImpl={fetchImpl as unknown as typeof fetch} restoreSession={false}>
        <Overview refreshMs={20} />
      </AuthProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('metric-totalUsers')).toHaveTextContent('12'));
    await waitFor(() => expect(fetchImpl.mock.calls.filter(([u]) => u.endsWith('/overview')).length).toBeGreaterThan(1));
  });
});
