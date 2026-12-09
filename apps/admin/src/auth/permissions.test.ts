import { describe, expect, it } from 'vitest';
import { can, navItemsFor } from './permissions.js';

describe('permissions', () => {
  it('orders support < admin < super_admin', () => {
    expect(can('support', 'user:adjust_coins')).toBe(false);
    expect(can('admin', 'user:adjust_coins')).toBe(true);
    expect(can('admin', 'config:edit')).toBe(false);
    expect(can('super_admin', 'config:edit')).toBe(true);
    expect(can('user', 'view:overview')).toBe(false);
    expect(can(null, 'view:overview')).toBe(false);
  });

  it('filters navigation by role', () => {
    expect(navItemsFor('support').map((i) => i.label)).toEqual(['Overview', 'Members', 'Review']);
    expect(navItemsFor('admin').map((i) => i.label)).not.toContain('Config');
    expect(navItemsFor('super_admin')).toHaveLength(8);
  });
});
