const TONES: Record<string, string> = {
  active: 'green',
  accepted: 'green',
  fulfilled: 'green',
  approved: 'green',
  lifted: 'green',
  pending: 'amber',
  pending_review: 'amber',
  flagged: 'amber',
  suspended: 'amber',
  banned: 'red',
  rejected: 'red',
  refunded: 'red',
  failed: 'red',
  confirmed: 'red',
  inactive: 'red',
  user: 'sky',
  support: 'indigo',
  admin: 'indigo',
  super_admin: 'indigo',
  earn: 'green',
  redeem: 'indigo',
  refund: 'sky',
  adjustment: 'amber',
};

/** Colored pill for statuses and roles. The visible text is the raw value with underscores spaced. */
export function Badge({ value, label }: { value: string; label?: string }) {
  const tone = TONES[value];
  return <span className={`badge${tone ? ` badge-${tone}` : ''}`}>{label ?? value.replace(/_/g, ' ')}</span>;
}
