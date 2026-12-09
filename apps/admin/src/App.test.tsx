import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { App } from './App.js';
import { AuthProvider } from './auth/AuthContext.js';
import { IDLE_TIMEOUT_MS } from './config.js';
import { fakeClock } from './test/fakeClock.js';

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
const SELF = '11111111-1111-4111-8111-111111111111';
const TARGET = '22222222-2222-4222-8222-222222222222';
const targetUser = (over: Record<string, unknown> = {}) => ({
  id: TARGET,
  email: 'bob@example.com',
  displayName: 'Bob',
  role: 'user',
  status: 'active',
  balance: 100,
  lifetimeCoinsEarned: 300,
  ...over,
});

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;

function renderApp(role: string, path: string, handler: Handler = () => json({ message: 'nope' }, 404)) {
  const clock = fakeClock();
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/auth/login'))
      return json({ accessToken: 't', expiresIn: 900, user: { id: SELF, email: 'me@example.com', role } });
    if (url.endsWith('/auth/logout')) return json({});
    return handler(url, init);
  });
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider
        baseUrl="http://x/admin"
        fetchImpl={fetchImpl as unknown as typeof fetch}
        restoreSession={false}
        idleClock={clock}
        idleTimeoutMs={IDLE_TIMEOUT_MS}
      >
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
  return { clock, fetchImpl };
}

async function signIn() {
  await userEvent.type(await screen.findByLabelText('Email'), 'me@example.com');
  await userEvent.type(screen.getByLabelText('Password'), 'password1');
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  await screen.findByRole('navigation', { name: 'Main' });
}

const navLabels = () =>
  within(screen.getByRole('navigation', { name: 'Main' }))
    .getAllByRole('link')
    .map((a) => a.textContent);

describe('Admin_Dashboard idle timeout (14.12)', () => {
  it('logs out after 15 minutes of inactivity and shows the login screen', async () => {
    const { clock, fetchImpl } = renderApp('admin', '/');
    await signIn();
    act(() => clock.advance(IDLE_TIMEOUT_MS - 1));
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    act(() => clock.advance(1));
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/inactivity/);
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
    await waitFor(() => expect(fetchImpl.mock.calls.some(([u]) => u.endsWith('/auth/logout'))).toBe(true));
  });

  it('activity postpones the logout', async () => {
    const { clock } = renderApp('admin', '/');
    await signIn();
    act(() => clock.advance(IDLE_TIMEOUT_MS - 1000));
    act(() => {
      window.dispatchEvent(new Event('mousemove'));
    });
    act(() => clock.advance(IDLE_TIMEOUT_MS - 1000));
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    act(() => clock.advance(1000));
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });
});

describe('Admin_Dashboard role-based navigation (14.13)', () => {
  it('redirects unauthenticated visitors to the login screen', async () => {
    renderApp('admin', '/audit');
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });

  it.each([
    ['support', ['Overview', 'Members', 'Review']],
    ['admin', ['Overview', 'Members', 'Waitlist', 'Review', 'Rewards', 'Redemptions', 'Audit Log']],
    ['super_admin', ['Overview', 'Members', 'Waitlist', 'Review', 'Rewards', 'Redemptions', 'Config', 'Audit Log']],
  ])('shows the right nav entries for %s', async (role, expected) => {
    renderApp(role, '/review');
    await signIn();
    expect(navLabels()).toEqual(expected);
  });

  it('redirects a support user away from admin-only routes', async () => {
    renderApp('support', '/rewards');
    await signIn();
    await waitFor(() => expect(screen.queryByRole('heading', { name: /rewards/i })).toBeNull());
    expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  });

  it('redirects an admin away from the super-admin-only Config route', async () => {
    renderApp('admin', '/config');
    await signIn();
    await waitFor(() => expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page'));
    expect(screen.queryByRole('link', { name: 'Config' })).toBeNull();
  });

  it('shows the Coin adjustment form to admins but not to support', async () => {
    const handler: Handler = (url) => (url.endsWith(`/users/${TARGET}`) ? json(targetUser()) : json({ message: 'x' }, 404));
    const a = renderApp('admin', `/users/${TARGET}`, handler);
    await signIn();
    expect(await screen.findByRole('form', { name: 'Coin adjustment' })).toBeInTheDocument();
    expect(a.fetchImpl).toHaveBeenCalled();
  });

  it('hides the Coin adjustment form from support', async () => {
    const handler: Handler = (url) => (url.endsWith(`/users/${TARGET}`) ? json(targetUser()) : json({ message: 'x' }, 404));
    renderApp('support', `/users/${TARGET}`, handler);
    await signIn();
    await screen.findByRole('region', { name: 'Wallet' });
    expect(screen.queryByRole('form', { name: 'Coin adjustment' })).toBeNull();
  });
});

describe('Coin adjustment confirmation (19.7)', () => {
  const handler: Handler = (url) => (url.endsWith(`/users/${TARGET}`) ? json(targetUser()) : json({ message: 'x' }, 404));
  const adjustments = (f: ReturnType<typeof renderApp>['fetchImpl']) =>
    f.mock.calls.filter(([u]) => u.endsWith('/adjustments'));

  async function fillAndReview() {
    await userEvent.type(await screen.findByLabelText(/Amount/), '-25');
    await userEvent.type(screen.getByLabelText(/Adjustment reason/), 'fraud correction');
    await userEvent.click(screen.getByRole('button', { name: 'Review adjustment' }));
    return screen.findByRole('dialog');
  }

  it('summarizes user, amount and reason, and posts nothing until confirmed; cancel posts nothing', async () => {
    const { fetchImpl } = renderApp('admin', `/users/${TARGET}`, handler);
    await signIn();
    const dialog = await fillAndReview();
    expect(dialog).toHaveTextContent('Bob (bob@example.com)');
    expect(dialog).toHaveTextContent('-25 points');
    expect(dialog).toHaveTextContent('fraud correction');
    expect(adjustments(fetchImpl)).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(adjustments(fetchImpl)).toHaveLength(0);
  });

  it('posts the adjustment once on confirm', async () => {
    const posted: Handler = (url, init) =>
      url.endsWith('/adjustments') && init?.method === 'POST' ? json({ ok: true }) : handler(url, init);
    const { fetchImpl } = renderApp('admin', `/users/${TARGET}`, posted);
    await signIn();
    const dialog = await fillAndReview();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Apply adjustment' }));
    await waitFor(() => expect(adjustments(fetchImpl)).toHaveLength(1));
    const body = JSON.parse(String(adjustments(fetchImpl)[0]?.[1]?.body));
    expect(body).toMatchObject({ amount: -25, reason: 'fraud correction' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('User deletion confirmation (26.5)', () => {
  const handlerFor = (over: Record<string, unknown> = {}): Handler => (url) =>
    url.endsWith(`/users/${TARGET}`) ? json(targetUser(over)) : json({ message: 'x' }, 404);

  it('is hidden for Administrator (non-Super_Admin) viewers', async () => {
    renderApp('admin', `/users/${TARGET}`, handlerFor());
    await signIn();
    await screen.findByRole('region', { name: 'Wallet' });
    expect(screen.queryByRole('button', { name: 'Delete user' })).toBeNull();
  });

  it('keeps the destructive button disabled until the typed email matches exactly', async () => {
    const { fetchImpl } = renderApp('super_admin', `/users/${TARGET}`, handlerFor());
    await signIn();
    await userEvent.click(await screen.findByRole('button', { name: 'Delete user' }));
    const submit = screen.getByRole('button', { name: 'Permanently delete' });
    await userEvent.type(screen.getByLabelText(/Deletion reason/), 'requested by user');
    await userEvent.type(screen.getByLabelText(/to confirm/), 'bob@example.co');
    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/to confirm/), 'm');
    expect(submit).toBeEnabled();
    await userEvent.type(screen.getByLabelText(/to confirm/), 'x');
    expect(submit).toBeDisabled();
    expect(fetchImpl.mock.calls.some(([u]) => u.endsWith('/delete'))).toBe(false);
  });

  it('disables deletion when the target is an Administrator', async () => {
    renderApp('super_admin', `/users/${TARGET}`, handlerFor({ role: 'admin' }));
    await signIn();
    expect(await screen.findByRole('button', { name: 'Delete user' })).toBeDisabled();
  });
});
