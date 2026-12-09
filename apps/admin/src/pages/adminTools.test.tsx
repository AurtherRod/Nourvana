import { useEffect, type ReactNode } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '../auth/AuthContext.js';
import { AuditLog } from './AuditLog.js';
import { Config, validateConfig } from './Config.js';
import { DeleteSection, RoleSection } from './UserDetail.js';
import { UserList } from './UserList.js';
import { Waitlist } from './Waitlist.js';

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
const U = '11111111-1111-4111-8111-111111111111';
const sessionFor = (role: string) => ({ accessToken: 't', expiresIn: 900, user: { id: U, email: 'a@example.com', role } });

function LoggedIn({ children }: { children: ReactNode }) {
  const { user, login } = useAuth();
  useEffect(() => {
    void login({ email: 'a@example.com', password: 'password1' });
  }, [login]);
  return user ? <>{children}</> : null;
}
function renderAs(role: string, fetchImpl: (u: string, i?: RequestInit) => Promise<Response>, ui: ReactNode) {
  const wrapped = vi.fn(async (url: string, init?: RequestInit) =>
    url.endsWith('/auth/login') ? json(sessionFor(role)) : fetchImpl(url, init),
  );
  render(
    <MemoryRouter>
      <AuthProvider baseUrl="http://x/admin" fetchImpl={wrapped as unknown as typeof fetch} restoreSession={false}>
        <LoggedIn>{ui}</LoggedIn>
      </AuthProvider>
    </MemoryRouter>,
  );
  return wrapped;
}
const user = (over: Record<string, unknown> = {}) =>
  ({ id: '22222222-2222-4222-8222-222222222222', email: 'bob@example.com', displayName: 'Bob', role: 'user', ...over }) as never;

describe('validateConfig', () => {
  it('enforces bounds', () => {
    expect(validateConfig('1', '0')).toEqual({});
    expect(validateConfig('100000', '10000')).toEqual({});
    expect(Object.keys(validateConfig('0', '10001')).sort()).toEqual(['dailyCap', 'earningRate']);
    expect(validateConfig('100001', '5').earningRate).toBeDefined();
    expect(validateConfig('1.5', '-1').dailyCap).toBeDefined();
  });
});

describe('Config page', () => {
  it('confirms with a reason and PUTs the new values', async () => {
    const cfg = { earningRate: 100, dailyCap: 50, updatedAt: '2025-01-01T00:00:00.000Z' };
    const wrapped = renderAs(
      'super_admin',
      async (_u, init) => (init?.method === 'PUT' ? json({ ...cfg, earningRate: 200 }) : json(cfg)),
      <Config />,
    );
    expect(await screen.findByText(/apply prospectively/i)).toBeInTheDocument();
    const rate = await screen.findByLabelText(/Earning rate/);
    await userEvent.clear(rate);
    await userEvent.type(rate, '200');
    await userEvent.click(screen.getByRole('button', { name: 'Review change' }));
    await userEvent.type(screen.getByLabelText('Reason'), 'tuning rate');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save configuration' }));
    await waitFor(() => {
      const put = wrapped.mock.calls.find(([, i]) => i?.method === 'PUT');
      expect(put?.[0]).toBe('http://x/admin/config');
      expect(JSON.parse(String(put?.[1]?.body))).toEqual({ earningRate: 200, dailyCap: 50, reason: 'tuning rate' });
    });
  });

  it('blocks out-of-range values', async () => {
    renderAs('super_admin', async () => json({ earningRate: 100, dailyCap: 50, updatedAt: 'x' }), <Config />);
    const cap = await screen.findByLabelText(/Daily cap/);
    await userEvent.clear(cap);
    await userEvent.type(cap, '10001');
    expect(screen.getByRole('button', { name: 'Review change' })).toBeDisabled();
  });
});

describe('Audit Log page', () => {
  const entry = {
    id: 'e1',
    adminId: U,
    actionType: 'config_change',
    targetType: 'system_config',
    targetId: null,
    reason: 'because',
    beforeValue: { earningRate: 1 },
    afterValue: { earningRate: 2 },
    requestId: null,
    createdAt: '2025-01-01T00:00:00.000Z',
  };
  it('lists entries, expands before/after, and applies filters', async () => {
    const wrapped = renderAs(
      'admin',
      async () => json({ items: [entry], page: 1, pageSize: 25, total: 1 }),
      <AuditLog />,
    );
    expect(await screen.findByText('config_change')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Show before\/after/ }));
    expect(screen.getByText(/"earningRate": 2/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Action type'), 'config_change');
    await userEvent.type(screen.getByLabelText('Target type'), 'system_config');
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => {
      const last = String(wrapped.mock.calls.at(-1)?.[0]);
      expect(last).toContain('actionType=config_change');
      expect(last).toContain('targetType=system_config');
    });
  });
  it('shows an empty state', async () => {
    renderAs('admin', async () => json({ items: [], page: 1, pageSize: 25, total: 0 }), <AuditLog />);
    expect(await screen.findByTestId('empty-state')).toBeInTheDocument();
  });
});

describe('CSV export', () => {
  const list = { items: [], page: 1, pageSize: 25, total: 0 };
  it('is hidden for admins', async () => {
    renderAs('admin', async () => json(list), <UserList />);
    await screen.findByTestId('empty-state');
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull();
  });
  it('downloads with the auth header and reports errors', async () => {
    const create = vi.fn(() => 'blob:x');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    let fail = false;
    const wrapped = renderAs(
      'super_admin',
      async (url) =>
        url.includes('/users/export')
          ? fail
            ? json({ error: { code: 'X', message: 'Export broke' } }, 500)
            : new Response('id\n1', { status: 200, headers: { 'Content-Type': 'text/csv' } })
          : json(list),
      <UserList />,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(click).toHaveBeenCalled();
    const call = wrapped.mock.calls.find(([u]) => u.includes('/users/export'));
    expect(call?.[0]).not.toContain('page=');
    expect(new Headers(call?.[1]?.headers).get('Authorization')).toBe('Bearer t');
    fail = true;
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(await screen.findByText('Export broke')).toBeInTheDocument();
  });
});

describe('Delete and role sections', () => {
  it('are hidden for non-Super_Admin', async () => {
    renderAs('admin', async () => json({}), (
      <>
        <DeleteSection user={user()} onDeleted={() => undefined} />
        <RoleSection user={user()} onChanged={() => undefined} />
        <p>ready</p>
      </>
    ));
    await screen.findByText('ready');
    expect(screen.queryByRole('button', { name: 'Delete user' })).toBeNull();
    expect(screen.queryByLabelText('New role')).toBeNull();
  });

  it('requires the typed email and a reason before deleting', async () => {
    const onDeleted = vi.fn();
    const wrapped = renderAs('super_admin', async () => json({ id: 'x', deleted: true }), (
      <DeleteSection user={user()} onDeleted={onDeleted} />
    ));
    await userEvent.click(await screen.findByRole('button', { name: 'Delete user' }));
    const submit = screen.getByRole('button', { name: 'Permanently delete' });
    await userEvent.type(screen.getByLabelText(/Deletion reason/), 'requested by user');
    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/to confirm/), 'bob@example.com');
    expect(submit).toBeEnabled();
    await userEvent.click(submit);
    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
    const post = wrapped.mock.calls.find(([u]) => u.endsWith('/delete'));
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ confirmEmail: 'bob@example.com', reason: 'requested by user' });
  });

  it('disables deletion for administrator-role targets', async () => {
    renderAs('super_admin', async () => json({}), <DeleteSection user={user({ role: 'admin' })} onDeleted={() => undefined} />);
    expect(await screen.findByRole('button', { name: 'Delete user' })).toBeDisabled();
  });

  it('assigns a role after confirmation with a reason', async () => {
    const onChanged = vi.fn();
    const wrapped = renderAs('super_admin', async () => json({}), <RoleSection user={user()} onChanged={onChanged} />);
    await userEvent.selectOptions(await screen.findByLabelText('New role'), 'support');
    await userEvent.click(screen.getByRole('button', { name: 'Change role' }));
    await userEvent.type(screen.getByLabelText('Reason'), 'new hire');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Change role' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    const put = wrapped.mock.calls.find(([, i]) => i?.method === 'PUT');
    expect(put?.[0]).toBe('http://x/admin/users/22222222-2222-4222-8222-222222222222/role');
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ role: 'support', reason: 'new hire' });
  });
});

describe('Waitlist', () => {
  const entry = (email: string) => ({ id: crypto.randomUUID(), email, status: 'pending', inviteCode: null, approvedAt: null, usedAt: null, createdAt: '2026-01-01T00:00:00.000Z' });
  it('approves the oldest batch after confirmation and shows the invite codes', async () => {
    const posts: unknown[] = [];
    renderAs(
      'admin',
      async (url, init) => {
        if (url.includes('/waitlist/approve')) {
          posts.push(JSON.parse(String(init?.body)));
          return json({ approved: [{ ...entry('w1@x.com'), status: 'approved', inviteCode: 'ABC123DEF0', approvedAt: '2026-01-02T00:00:00.000Z' }] });
        }
        return json({ items: [entry('w1@x.com'), entry('w2@x.com')], page: 1, pageSize: 25, total: 2 });
      },
      <Waitlist />,
    );
    expect(await screen.findByText('w1@x.com')).toBeInTheDocument();
    const size = screen.getByLabelText('Batch size');
    await userEvent.clear(size);
    await userEvent.type(size, '1');
    await userEvent.click(screen.getByRole('button', { name: 'Approve oldest 1' }));
    expect(posts).toHaveLength(0);
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(posts).toEqual([{ oldest: 1 }]));
    expect(await screen.findByText(/ABC123DEF0/)).toBeInTheDocument();
  });
  it('hides approval controls from support', async () => {
    renderAs('support', async () => json({ items: [entry('w1@x.com')], page: 1, pageSize: 25, total: 1 }), <Waitlist />);
    expect(await screen.findByText('w1@x.com')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve oldest/ })).toBeNull();
  });
});
