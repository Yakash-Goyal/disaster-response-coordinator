import { lazy, Suspense, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import type { UserRole } from './api/types';
import { AuthProvider } from './auth/AuthContext';
import { RequireRole } from './auth/RequireRole';
import { Layout } from './components/Layout';
import { SocketProvider } from './hooks/SocketContext';
import { LoginPage } from './pages/LoginPage';

// Each page is loaded only when it is first opened, so the first visit
// downloads less (the login page and the top bar come first).
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const NewReportPage = lazy(() => import('./pages/NewReportPage').then((m) => ({ default: m.NewReportPage })));
const DecisionLogPage = lazy(() => import('./pages/DecisionLogPage').then((m) => ({ default: m.DecisionLogPage })));
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })));
const ResourcesPage = lazy(() => import('./pages/ResourcesPage').then((m) => ({ default: m.ResourcesPage })));
const UsersPage = lazy(() => import('./pages/UsersPage').then((m) => ({ default: m.UsersPage })));
const ResponderPage = lazy(() => import('./pages/ResponderPage').then((m) => ({ default: m.ResponderPage })));

/** A page for the given roles only, shown while its code loads with a short message. */
function Page({ roles, children }: { roles: UserRole[]; children: ReactNode }) {
  return (
    <RequireRole roles={roles}>
      <Suspense fallback={<div className="page-message">Loading...</div>}>{children}</Suspense>
    </RequireRole>
  );
}

const CONTROL_ROOM: UserRole[] = ['commander', 'admin'];

/**
 * Screens and who may open them:
 *   /login        everyone
 *   /             commander, admin   (command dashboard)
 *   /reports/new  commander, admin   (log a report)
 *   /decisions    commander, admin   (decision log)
 *   /analytics    commander, admin   (after-action analytics)
 *   /resources    admin              (resource inventory)
 *   /users        admin              (user accounts)
 *   /responder    responder          (field responder view)
 */
export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <SocketProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route element={<Layout />}>
              <Route path="/" element={<Page roles={CONTROL_ROOM}><DashboardPage /></Page>} />
              <Route path="/reports/new" element={<Page roles={CONTROL_ROOM}><NewReportPage /></Page>} />
              <Route path="/decisions" element={<Page roles={CONTROL_ROOM}><DecisionLogPage /></Page>} />
              <Route path="/analytics" element={<Page roles={CONTROL_ROOM}><AnalyticsPage /></Page>} />
              <Route path="/resources" element={<Page roles={['admin']}><ResourcesPage /></Page>} />
              <Route path="/users" element={<Page roles={['admin']}><UsersPage /></Page>} />
              <Route path="/responder" element={<Page roles={['responder']}><ResponderPage /></Page>} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </SocketProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
