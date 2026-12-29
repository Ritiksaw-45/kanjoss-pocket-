import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { LanguageProvider } from './contexts/LanguageContext';
import { ToastProvider } from './contexts/ToastContext';
import { AppLayout } from './components/AppLayout';
import { LoadingSpinner } from './components/Feedback';

// Route-level code splitting keeps the initial login/dashboard payload small.
const AuthPage = lazy(() => import('./pages/AuthPage').then((m) => ({ default: m.AuthPage })));
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const WalletPage = lazy(() => import('./pages/WalletPage').then((m) => ({ default: m.WalletPage })));
const TransactionsPage = lazy(() => import('./pages/TransactionsPage').then((m) => ({ default: m.TransactionsPage })));
const PaymentPlannerPage = lazy(() => import('./pages/PaymentPlannerPage').then((m) => ({ default: m.PaymentPlannerPage })));
const MyQRPage = lazy(() => import('./pages/MyQRPage').then((m) => ({ default: m.MyQRPage })));
const ScanPayPage = lazy(() => import('./pages/ScanPayPage').then((m) => ({ default: m.ScanPayPage })));
const PaymentHistoryPage = lazy(() => import('./pages/PaymentHistoryPage').then((m) => ({ default: m.PaymentHistoryPage })));
const ReceiveMoneyPage = lazy(() => import('./pages/ReceiveMoneyPage').then((m) => ({ default: m.ReceiveMoneyPage })));
const PocketStrengthPage = lazy(() => import('./pages/PocketStrengthPage').then((m) => ({ default: m.PocketStrengthPage })));
const RemainingMoneyPage = lazy(() => import('./pages/RemainingMoneyPage').then((m) => ({ default: m.RemainingMoneyPage })));
const SavingsGoalsPage = lazy(() => import('./pages/SavingsGoalsPage').then((m) => ({ default: m.SavingsGoalsPage })));
const InvestLearnPage = lazy(() => import('./pages/InvestLearnPage').then((m) => ({ default: m.InvestLearnPage })));
const MayuraPage = lazy(() => import('./pages/MayuraPage').then((m) => ({ default: m.MayuraPage })));
const ReportsPage = lazy(() => import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const PublicPayPage = lazy(() => import('./pages/PublicPayPage').then((m) => ({ default: m.PublicPayPage })));

function PageFallback() {
  return <LoadingSpinner label="Loading page…" />;
}

function RequireAuth({ children }: { children: JSX.Element }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="flex min-h-screen items-center justify-center"><LoadingSpinner label="Checking your session…" /></div>;
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function AppRoutes() {
  const { user, loading } = useAuth();
  return (
    <Suspense fallback={<PageFallback />}>
      <Routes>
        <Route path="/login" element={!loading && user ? <Navigate to="/dashboard" replace /> : <AuthPage />} />
        <Route path="/pay/:token" element={<PublicPayPage />} />
        <Route path="/" element={<Navigate to={user ? '/dashboard' : '/login'} replace />} />
        <Route
          element={
            <RequireAuth>
              <AppLayout />
            </RequireAuth>
          }
        >
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/wallet" element={<WalletPage />} />
          <Route path="/transactions" element={<TransactionsPage />} />
          <Route path="/payments" element={<PaymentPlannerPage />} />
          <Route path="/scan-pay" element={<ScanPayPage />} />
          <Route path="/my-qr" element={<MyQRPage />} />
          <Route path="/payment-history" element={<PaymentHistoryPage />} />
          <Route path="/receive-money" element={<ReceiveMoneyPage />} />
          <Route path="/pocket-strength" element={<PocketStrengthPage />} />
          <Route path="/remaining-money" element={<RemainingMoneyPage />} />
          <Route path="/savings-goals" element={<SavingsGoalsPage />} />
          <Route path="/invest-learn" element={<InvestLearnPage />} />
          <Route path="/mayura" element={<MayuraPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Route>
        <Route path="*" element={<Navigate to={user ? '/dashboard' : '/login'} replace />} />
      </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <LanguageProvider>
        <ToastProvider>
          <BrowserRouter>
            <AppRoutes />
          </BrowserRouter>
        </ToastProvider>
      </LanguageProvider>
    </AuthProvider>
  );
}
