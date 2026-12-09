import type { Role } from '@fitbro/shared';

/** Administrator roles in ascending privilege order: support < admin < super_admin. */
export const ROLE_RANK: Record<Role, number> = { user: 0, support: 1, admin: 2, super_admin: 3 };

export type AdminRole = Extract<Role, 'support' | 'admin' | 'super_admin'>;

/** Minimum role required for each dashboard action. Later screens should add actions here. */
export const ACTION_MIN_ROLE = {
  // Navigation / read access
  'view:overview': 'support',
  'view:users': 'support',
  'view:review': 'support',
  'view:rewards': 'admin',
  'view:redemptions': 'admin',
  'view:config': 'super_admin',
  'view:audit': 'admin',
  'view:waitlist': 'admin',
  // Review queue
  'review:resolve': 'support',
  'review:lift_suspension': 'admin',
  // Users
  'user:edit': 'admin',
  'user:change_status': 'admin',
  'user:lift_ban': 'super_admin',
  'user:adjust_coins': 'admin',
  'user:assign_role': 'super_admin',
  'user:delete': 'super_admin',
  'user:export_csv': 'super_admin',
  // Rewards / redemptions / config
  'reward:manage': 'admin',
  'redemption:manage': 'admin',
  'config:edit': 'super_admin',
  'waitlist:approve': 'admin',
} as const satisfies Record<string, Role>;

export type Action = keyof typeof ACTION_MIN_ROLE;

export function hasRole(role: Role | null | undefined, minimum: Role): boolean {
  return role != null && ROLE_RANK[role] >= ROLE_RANK[minimum];
}

/** True when `role` may perform `action`. Unauthenticated (null) callers can do nothing. */
export function can(role: Role | null | undefined, action: Action): boolean {
  return hasRole(role, ACTION_MIN_ROLE[action]);
}

export interface NavItem {
  path: string;
  label: string;
  action: Action;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { path: '/', label: 'Overview', action: 'view:overview' },
  { path: '/users', label: 'Members', action: 'view:users' },
  { path: '/waitlist', label: 'Waitlist', action: 'view:waitlist' },
  { path: '/review', label: 'Review', action: 'view:review' },
  { path: '/rewards', label: 'Rewards', action: 'view:rewards' },
  { path: '/redemptions', label: 'Redemptions', action: 'view:redemptions' },
  { path: '/config', label: 'Config', action: 'view:config' },
  { path: '/audit', label: 'Audit Log', action: 'view:audit' },
];

export function navItemsFor(role: Role | null | undefined): NavItem[] {
  return NAV_ITEMS.filter((item) => can(role, item.action));
}
