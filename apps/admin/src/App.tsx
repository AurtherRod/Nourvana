import type { ReactElement } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Layout } from './Layout.js';
import { useAuth } from './auth/AuthContext.js';
import type { Action } from './auth/permissions.js';
import { Login } from './pages/Login.js';
import { Overview } from './pages/Overview.js';
import { AuditLog } from './pages/AuditLog.js';
import { Config } from './pages/Config.js';
import { Redemptions } from './pages/Redemptions.js';
import { Review } from './pages/Review.js';
import { Rewards } from './pages/Rewards.js';
import { Users } from './pages/Users.js';
import { Waitlist } from './pages/Waitlist.js';

function RequireAuth({ children }: { children: ReactElement }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <p className="loading">Loading…</p>;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return children;
}

function RequireAction({ action, children }: { action: Action; children: ReactElement }) {
  const { can } = useAuth();
  return can(action) ? children : <Navigate to="/" replace />;
}

const guarded = (action: Action, element: ReactElement) => (
  <RequireAction action={action}>{element}</RequireAction>
);

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={guarded('view:overview', <Overview />)} />
        <Route path="users/*" element={guarded('view:users', <Users />)} />
        <Route path="waitlist" element={guarded('view:waitlist', <Waitlist />)} />
        <Route path="review" element={guarded('view:review', <Review />)} />
        <Route path="rewards" element={guarded('view:rewards', <Rewards />)} />
        <Route path="redemptions" element={guarded('view:redemptions', <Redemptions />)} />
        <Route path="config" element={guarded('view:config', <Config />)} />
        <Route path="audit" element={guarded('view:audit', <AuditLog />)} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
