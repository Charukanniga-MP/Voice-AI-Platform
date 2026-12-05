import React, { useState, useEffect, Suspense, lazy } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext.js';
import { LanguageProvider } from './context/LanguageContext.js';
import { Navbar } from './components/Navbar.js';
import { LoginPage } from './pages/Login.js';
import { ResetPasswordPage } from './pages/ResetPassword.js';
import { DevSyncMonitor } from './components/DevSyncMonitor.js';
import { getSocket } from './services/socket.js';

interface TicketAlert {
  title: string;
  message: string;
}

interface QualityAlert {
  eventType: 'speech_recognition_failure' | 'dropped_call' | 'recording_upload_failure';
  count: number;
  threshold: number;
  windowMinutes: number;
}

const TicketNotificationToast: React.FC = () => {
  const { user } = useAuth();
  const [alert, setAlert] = useState<TicketAlert | null>(null);

  useEffect(() => {
    if (!user) return;
    const socket = getSocket();
    const onTicketNotification = (notification: TicketAlert) => {
      setAlert(notification);
      window.setTimeout(() => setAlert(current => current === notification ? null : current), 8000);
    };
    socket.on('ticket:notification', onTicketNotification);
    return () => { socket.off('ticket:notification', onTicketNotification); };
  }, [user]);

  if (!alert) return null;
  return (
    <div role="status" className="fixed right-4 top-20 z-[100] w-[min(24rem,calc(100vw-2rem))] rounded-xl border border-purple-200 bg-white p-4 text-sm shadow-xl">
      <div className="flex items-start justify-between gap-3">
        <div><strong className="text-slate-900">{alert.title}</strong><p className="mt-1 text-slate-600">{alert.message}</p></div>
        <button type="button" onClick={() => setAlert(null)} aria-label="Dismiss notification" className="rounded px-2 py-1 text-slate-500 hover:bg-slate-100">×</button>
      </div>
    </div>
  );
};

const CallQualityAlertToast: React.FC = () => {
  const { user } = useAuth();
  const [alert, setAlert] = useState<QualityAlert | null>(null);

  useEffect(() => {
    if (user?.role !== 'admin') return;
    const socket = getSocket();
    const onQualityAlert = (notification: QualityAlert) => {
      setAlert(notification);
      window.setTimeout(() => setAlert(current => current === notification ? null : current), 10000);
    };
    socket.on('call-quality:alert', onQualityAlert);
    return () => { socket.off('call-quality:alert', onQualityAlert); };
  }, [user?.id, user?.role]);

  if (!alert) return null;
  const labels: Record<QualityAlert['eventType'], string> = {
    speech_recognition_failure: 'Speech recognition failures',
    dropped_call: 'Dropped calls',
    recording_upload_failure: 'Recording upload failures'
  };
  return (
    <div role="alert" className="fixed right-4 top-36 z-[100] w-[min(25rem,calc(100vw-2rem))] rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm shadow-xl">
      <div className="flex items-start justify-between gap-3">
        <div>
          <strong className="text-amber-950">Call quality threshold reached</strong>
          <p className="mt-1 text-amber-900">
            {labels[alert.eventType]}: {alert.count} in {alert.windowMinutes} minutes (threshold {alert.threshold}).
          </p>
        </div>
        <button type="button" onClick={() => setAlert(null)} aria-label="Dismiss call quality alert" className="rounded px-2 py-1 text-amber-800 hover:bg-amber-100">×</button>
      </div>
    </div>
  );
};

// Lazy-loaded role dashboards for optimal initial bundle loading speed and memory efficiency
const CustomerDashboard = lazy(() =>
  import('./pages/CustomerDashboard.js').then(module => ({ default: module.CustomerDashboard }))
);
const AgentDashboard = lazy(() =>
  import('./pages/AgentDashboard.js').then(module => ({ default: module.AgentDashboard }))
);
const AdminDashboard = lazy(() =>
  import('./pages/AdminDashboard.js').then(module => ({ default: module.AdminDashboard }))
);
const PublicTalkPage = lazy(() =>
  import('./pages/PublicTalk.js').then(module => ({ default: module.PublicTalkPage }))
);

const RoleLoader: React.FC<{ roleName: string }> = ({ roleName }) => (
  <div className="flex-1 flex flex-col items-center justify-center p-12 min-h-[400px]">
    <div className="w-10 h-10 rounded-2xl bg-indigo-600 flex items-center justify-center text-white shadow-lg animate-bounce mb-3">
      <span className="font-extrabold text-base">K</span>
    </div>
    <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider animate-pulse">
      Preparing {roleName} workspace...
    </p>
  </div>
);

const checkIsResetRoute = (): boolean => {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname.toLowerCase();
  const search = new URLSearchParams(window.location.search);
  return (
    path === '/reset-password' ||
    path.startsWith('/reset-password') ||
    search.get('view') === 'reset-password' ||
    search.get('mode') === 'reset' ||
    (search.has('token') && !search.has('user'))
  );
};

const checkIsTalkRoute = (): boolean => {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname.toLowerCase();
  const search = new URLSearchParams(window.location.search);
  return path === '/talk' || path.startsWith('/talk/') || search.get('view') === 'talk' || search.get('mode') === 'talk';
};

const MainApp: React.FC = () => {
  const { user, isLoading } = useAuth();
  const [_currentRoleView, setCurrentRoleView] = useState<string | null>(null);
  const [isResetView, setIsResetView] = useState<boolean>(checkIsResetRoute);
  const [isTalkView, setIsTalkView] = useState<boolean>(checkIsTalkRoute);

  useEffect(() => {
    const handleUrlChange = () => {
      setIsResetView(checkIsResetRoute());
      setIsTalkView(checkIsTalkRoute());
    };
    window.addEventListener('popstate', handleUrlChange);
    window.addEventListener('hashchange', handleUrlChange);
    return () => {
      window.removeEventListener('popstate', handleUrlChange);
      window.removeEventListener('hashchange', handleUrlChange);
    };
  }, []);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
        <div className="w-12 h-12 rounded-2xl bg-indigo-600 flex items-center justify-center text-white shadow-xl animate-bounce mb-3">
          <span className="font-extrabold text-xl">K</span>
        </div>
        <p className="text-xs font-semibold text-slate-500 tracking-wider uppercase animate-pulse">
          Loading KAIRA Voice Core...
        </p>
      </div>
    );
  }

  // Password Reset View: ALWAYS rendered whenever the route or query is reset-password
  if (isResetView) {
    return (
      <ResetPasswordPage
        onBackToLogin={() => {
          window.history.pushState({}, document.title, '/');
          setIsResetView(false);
        }}
      />
    );
  }

  // Option A/B Public "Talk to Agent" route (₹0 browser call without requiring customer login)
  if (isTalkView) {
    return (
      <Suspense fallback={<RoleLoader roleName="Public Talk to Agent" />}>
        <PublicTalkPage
          onGoToLogin={() => {
            window.history.pushState({}, document.title, '/');
            setIsTalkView(false);
          }}
        />
      </Suspense>
    );
  }

  // Not logged in -> Show ONE Unified Login page
  if (!user) {
    return <LoginPage onAuthSuccess={(role) => setCurrentRoleView(role)} />;
  }

  // Determine view based on user's authorized role
  const role = user.role;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <Navbar />
      <TicketNotificationToast />
      <CallQualityAlertToast />

      <div className="flex-1">
        <Suspense fallback={<RoleLoader roleName={role} />}>
          {role === 'customer' && <CustomerDashboard />}
          {role === 'agent' && <AgentDashboard />}
          {role === 'admin' && <AdminDashboard />}
        </Suspense>
      </div>

      <DevSyncMonitor />
    </div>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <LanguageProvider>
        <MainApp />
      </LanguageProvider>
    </AuthProvider>
  );
}
