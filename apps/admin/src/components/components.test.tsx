import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from './ConfirmDialog.js';
import { EmptyState } from './EmptyState.js';
import { NO_USERS_MESSAGE } from '../pages/UserList.js';

describe('ConfirmDialog', () => {
  it('summarizes the action and calls confirm/cancel handlers', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        title="Confirm coin adjustment"
        summary={[
          { label: 'User', value: 'Ann (ann@example.com)' },
          { label: 'Amount', value: '+50 coins' },
          { label: 'Reason', value: 'Support goodwill' },
        ]}
        confirmLabel="Apply adjustment"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    expect(screen.getByRole('dialog', { name: 'Confirm coin adjustment' })).toBeInTheDocument();
    expect(screen.getByText('Ann (ann@example.com)')).toBeInTheDocument();
    expect(screen.getByText('+50 coins')).toBeInTheDocument();
    expect(screen.getByText('Support goodwill')).toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Apply adjustment' }));
    expect(onConfirm).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('disables buttons while busy', () => {
    render(<ConfirmDialog title="t" summary={[]} busy onConfirm={() => undefined} onCancel={() => undefined} />);
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled();
  });
});

describe('EmptyState', () => {
  it('shows the no-results message', () => {
    render(<EmptyState message={NO_USERS_MESSAGE} />);
    expect(screen.getByRole('status')).toHaveTextContent(NO_USERS_MESSAGE);
  });
});
