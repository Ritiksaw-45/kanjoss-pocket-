import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  ArrowDownLeft,
  BarChart3,
  Bot,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  FileBarChart,
  GraduationCap,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  MoreHorizontal,
  QrCode,
  ScanLine,
  Settings as SettingsIcon,
  ShieldCheck,
  Target,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { Button } from './Button';
import { Badge } from './Feedback';
import { GlobalSearch } from './GlobalSearch';
import { LanguageSelector } from './LanguageSelector';
import { MayuraDrawer } from './MayuraDrawer';
import { NotificationBell } from './NotificationBell';

export const NAV_ITEMS = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/wallet', label: 'E-Wallet', icon: Wallet },
  { to: '/transactions', label: 'Transactions', icon: BarChart3 },
  { to: '/payments', label: 'Payment Planner', icon: CalendarClock },
  { to: '/scan-pay', label: 'Scan & Pay', icon: ScanLine },
  { to: '/my-qr', label: 'My QR', icon: QrCode },
  { to: '/payment-history', label: 'Payment History', icon: History },
  { to: '/receive-money', label: 'Receive Money', icon: ArrowDownLeft },
  { to: '/pocket-strength', label: 'Pocket Strength', icon: ShieldCheck },
  { to: '/savings-goals', label: 'Savings Goals', icon: Target },
  { to: '/invest-learn', label: 'Invest & Learn', icon: GraduationCap },
  { to: '/mayura', label: 'Mayura AI Assistant', icon: Bot },
  { to: '/reports', label: 'Reports', icon: FileBarChart },
  { to: '/settings', label: 'Settings', icon: SettingsIcon },
] as const;

const BOTTOM_NAV = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/wallet', label: 'Wallet', icon: Wallet },
  { to: '/payments', label: 'Payments', icon: CalendarClock },
  { to: '/mayura', label: 'Mayura', icon: Bot },
] as const;

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link to="/dashboard" className="flex items-center gap-2.5">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-background font-extrabold shadow-glow">
        K
      </span>
      {!compact && (
        <span className="leading-tight">
          <span className="block text-sm font-extrabold tracking-tight text-ink">KANJOOS</span>
          <span className="block text-[10px] font-semibold tracking-[0.18em] text-primary">POCKET AI</span>
        </span>
      )}
    </Link>
  );
}

function SidebarLinks({ onNavigate, collapsed }: { onNavigate?: () => void; collapsed?: boolean }) {
  return (
    <nav className="flex flex-col gap-1" aria-label="Main navigation">
      {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          onClick={onNavigate}
          title={collapsed ? label : undefined}
          className={({ isActive }) =>
            `group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
              collapsed ? 'justify-center' : ''
            } ${
              isActive
                ? 'bg-primary/15 text-primary-soft'
                : 'text-muted hover:bg-white/[0.06] hover:text-ink'
            }`
          }
        >
          {({ isActive }) => (
            <>
              <Icon className={`h-[18px] w-[18px] shrink-0 ${isActive ? 'text-primary' : ''}`} />
              {!collapsed && <span className="truncate">{label}</span>}
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

export function AppLayout({ children }: { children?: ReactNode }) {
  const { user, logout } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [drawerOpen]);

  const handleLogout = async () => {
    await logout();
    showToast('Signed out successfully.', 'success');
    navigate('/login');
  };

  return (
    <div className="min-h-screen bg-background text-ink">
      {/* Header */}
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-background/95 backdrop-blur">
        <div className="flex h-16 items-center gap-3 px-4 lg:px-6">
          <button
            type="button"
            aria-label="Open navigation menu"
            onClick={() => setDrawerOpen(true)}
            className="rounded-xl border border-white/10 bg-surface p-2 text-muted hover:text-ink lg:hidden"
          >
            <Menu className="h-5 w-5" />
          </button>
          <Brand />
          <span className="hidden text-[11px] font-medium text-muted xl:inline">
            Your Money. Your Decisions. Your Future.
          </span>

          <div className="ml-auto hidden flex-1 justify-center md:flex">
            <GlobalSearch />
          </div>

          <div className="ml-auto flex items-center gap-2 md:ml-0">
            <div className="hidden sm:block">
              <LanguageSelector compact />
            </div>
            <NotificationBell />
            <Link
              to="/settings"
              aria-label="Settings"
              className="hidden h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-surface text-muted transition hover:text-ink sm:flex"
            >
              <SettingsIcon className="h-4 w-4" />
            </Link>
            <div className="hidden items-center gap-2 rounded-xl border border-white/10 bg-surface px-2.5 py-1.5 lg:flex">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/20 text-xs font-bold text-primary">
                {(user?.name || 'U').slice(0, 1).toUpperCase()}
              </span>
              <div className="leading-tight">
                <p className="max-w-[110px] truncate text-xs font-semibold text-ink">{user?.name || 'Account'}</p>
                {user?.is_demo && <p className="text-[10px] text-primary">Demo account</p>}
              </div>
              <button
                type="button"
                onClick={() => void handleLogout()}
                aria-label="Log out"
                title="Log out"
                className="ml-1 text-muted transition hover:text-error"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </header>

      <div className="flex">
        {/* Desktop collapsible sidebar */}
        <aside
          className={`sticky top-16 hidden h-[calc(100vh-4rem)] shrink-0 flex-col border-r border-white/[0.06] bg-surface/50 py-5 transition-all duration-200 lg:flex ${
            collapsed ? 'w-[74px] px-3' : 'w-[248px] px-4'
          }`}
        >
          <div className={`mb-4 flex items-center ${collapsed ? 'justify-center' : 'justify-between'}`}>
            {!collapsed && <span className="px-2 text-[11px] font-semibold uppercase tracking-wider text-muted">Workspace</span>}
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="rounded-lg p-1.5 text-muted hover:bg-white/[0.06] hover:text-ink"
            >
              {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
            </button>
          </div>
          <div className="flex-1 overflow-y-auto">
            <SidebarLinks collapsed={collapsed} />
          </div>
          {!collapsed && user?.is_demo && (
            <div className="mt-4 rounded-xl border border-warning/30 bg-warning/10 p-3">
              <Badge tone="warning">Demo mode</Badge>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                Fictional sample student account. Reset anytime from Settings or Dashboard.
              </p>
            </div>
          )}
        </aside>

        {/* Tablet/mobile drawer */}
        {drawerOpen && (
          <div
            className="fixed inset-0 z-[65] flex bg-background/75 backdrop-blur-sm lg:hidden"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setDrawerOpen(false);
            }}
          >
            <aside className="flex h-full w-[280px] flex-col border-r border-white/10 bg-surface p-4">
              <div className="mb-6 flex items-center justify-between">
                <Brand />
                <button
                  type="button"
                  aria-label="Close navigation menu"
                  onClick={() => setDrawerOpen(false)}
                  className="rounded-lg p-1.5 text-muted hover:text-ink"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="mb-4 md:hidden">
                <GlobalSearch />
              </div>
              <div className="mb-4 sm:hidden">
                <LanguageSelector compact />
              </div>
              <div className="flex-1 overflow-y-auto">
                <SidebarLinks onNavigate={() => setDrawerOpen(false)} />
              </div>
              <div className="mt-4 border-t border-white/[0.06] pt-4">
                <p className="mb-2 truncate text-xs font-medium text-ink">{user?.name}</p>
                <Button variant="outline" size="sm" fullWidth onClick={() => void handleLogout()} leftIcon={<LogOut className="h-3.5 w-3.5" />}>
                  Log out
                </Button>
              </div>
            </aside>
          </div>
        )}

        <main className="min-w-0 flex-1 px-4 pb-28 pt-6 md:px-6 lg:pb-10">
          <div className="mx-auto max-w-[1400px]">{children ?? <Outlet />}</div>
        </main>
      </div>

      {/* Mobile bottom navigation */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 flex items-center justify-around border-t border-white/[0.08] bg-surface/95 px-2 py-2 backdrop-blur md:hidden"
      >
        {BOTTOM_NAV.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              `flex flex-col items-center gap-0.5 rounded-lg px-2 py-1 text-[10px] font-medium transition ${
                isActive ? 'text-primary' : 'text-muted'
              }`
            }
          >
            <Icon className="h-5 w-5" />
            {label}
          </NavLink>
        ))}
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="flex flex-col items-center gap-0.5 rounded-lg px-2 py-1 text-[10px] font-medium text-muted"
        >
          <MoreHorizontal className="h-5 w-5" />
          More
        </button>
      </nav>

      <MayuraDrawer />
    </div>
  );
}
