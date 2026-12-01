/** Admin_API base URL (already includes the `/admin` prefix), without a trailing slash. */
export const ADMIN_API_BASE_URL: string = (
  import.meta.env.VITE_ADMIN_API_BASE_URL ?? 'http://localhost:3000/admin'
).replace(/\/+$/, '');

/** Idle period after which the dashboard logs out (Requirement 14.12). */
export const IDLE_TIMEOUT_MS = 15 * 60 * 1000;
