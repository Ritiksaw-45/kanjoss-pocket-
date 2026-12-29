import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Bot,
  CalendarClock,
  ChevronDown,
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
  RefreshCw,
  ScanLine,
  Settings as SettingsIcon,
  ShieldCheck,
  Target,
  UserRound,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { Button } from './Button';
import { Badge } from './Feedback';
import { GlobalSearch } from './GlobalSearch';
import { KanjoosMascot } from './KanjoosMascot';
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

const NAV_GROUPS = [
  { label: 'Money', paths: ['/dashboard', '/wallet', '/transactions', '/payments'] },
  { label: 'Pay', paths: ['/scan-pay', '/my-qr', '/payment-history', '/receive-money'] },
  { label: 'Grow', paths: ['/pocket-strength', '/savings-goals', '/invest-learn'] },
  { label: 'Insights', paths: ['/mayura', '/reports'] },
] as const;

const BOTTOM_NAV = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/wallet', label: 'Wallet', icon: Wallet },
  { to: '/payments', label: 'Payments', icon: CalendarClock },
  { to: '/mayura', label: 'Mayura', icon: Bot },
] as const;

function itemsForPaths(paths: readonly string[]) {
  return NAV_ITEMS.filter((item) => paths.includes(item.to));
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link to="/dashboard" className="flex min-w-0 items-center gap-2.5">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl gradient-brand text-white shadow-glow">
        <KanjoosMascot size="xs" />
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
                ? 'bg-primary/12 text-primary font-semibold'
                : 'text-muted hover:bg-primary/10 hover:text-ink'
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
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);

  // Close overlays on navigation or Escape so menus never linger over the next page.
  useEffect(() => {
    setDrawerOpen(false);
    setOpenMenu(null);
  }, [location.pathname]);

  useEffect(() => {
    if (!drawerOpen && !openMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDrawerOpen(false);
        setOpenMenu(null);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (openMenu && headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const previousOverflow = document.body.style.overflow;
    if (drawerOpen) document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [drawerOpen, openMenu]);

  const handleLogout = async () => {
    setOpenMenu(null);
    setDrawerOpen(false);
    await logout();
    showToast('Signed out successfully.', 'success');
    navigate('/login');
  };

  return (
    <div className="min-h-screen bg-background text-ink">
      {/* Dynamic top navigation bar */}
      <header ref={headerRef} className="sticky top-0 z-40 border-b border-[#CFE4EC] bg-white/95 backdrop-blur">
        <div className="flex h-16 items-center gap-2 px-3 sm:gap-3 sm:px-4 lg:px-6">
          <button
            type="button"
            aria-label="Open navigation menu"
            onClick={() => setDrawerOpen(true)}
            className="rounded-xl border border-[#D3E6ED] bg-[#F0F8FB] p-2 text-muted transition hover:text-primary lg:hidden"
          >
            <Menu className="h-5 w-5" />
          </button>
          <Brand />

          {/* Desktop navigation dropdowns */}
          <nav aria-label="Quick navigation" className="ml-4 hidden items-center gap-1 xl:flex">
            {NAV_GROUPS.map((group) => {
              const active = group.paths.some((p) => location.pathname === p);
              const isOpen = openMenu === group.label;
              return (
                <div key={group.label} className="relative">
                  <button
                    type="button"
                    aria-haspopup="true"
                    aria-expanded={isOpen}
                    onClick={() => setOpenMenu(isOpen ? null : group.label)}
                    className={`inline-flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                      active ? 'bg-primary/12 text-primary' : 'text-muted hover:bg-primary/10 hover:text-ink'
                    }`}
                  >
                    {group.label}
                    <ChevronDown className={`h-3.5 w-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {isOpen && (
                    <div className="absolute left-0 top-full z-50 mt-2 w-56 rounded-2xl border border-[#CFE4EC] bg-white p-2 shadow-card">
                      {itemsForPaths(group.paths).map(({ to, label, icon: Icon }) => (
                        <NavLink
                          key={to}
                          to={to}
                          onClick={() => setOpenMenu(null)}
                          className={({ isActive }) =>
                            `flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium transition ${
                              isActive ? 'bg-primary/12 text-primary' : 'text-muted hover:bg-[#EAF5F8] hover:text-ink'
                            }`
                          }
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                          <span className="truncate">{label}</span>
                        </NavLink>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>

          {/* History controls */}
          <div className="ml-auto hidden items-center gap-1 rounded-xl border border-[#CFE4EC] bg-[#F0F8FB] p-0.5 md:flex xl:ml-2">
            <button
              type="button"
              aria-label="Go back"
              title="Back"
              onClick={() => navigate(-1)}
              className="rounded-lg p-1.5 text-muted transition hover:bg-white hover:text-primary"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label="Go forward"
              title="Forward"
              onClick={() => navigate(1)}
              className="rounded-lg p-1.5 text-muted transition hover:bg-white hover:text-primary"
            >
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label="Refresh page"
              title="Refresh"
              onClick={() => window.location.reload()}
              className="rounded-lg p-1.5 text-muted transition hover:bg-white hover:text-primary"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>

          <div className="ml-auto hidden min-w-0 flex-1 justify-center px-2 md:flex xl:ml-0">
            <GlobalSearch />
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2 md:ml-0">
            {user && (
              <>
                <div className="hidden sm:block">
                  <LanguageSelector compact />
                </div>
                <NotificationBell />
                <Link
                  to="/settings"
                  aria-label="Settings"
                  className="hidden h-9 w-9 items-center justify-center rounded-xl border border-[#D3E6ED] bg-[#F0F8FB] text-muted transition hover:text-primary sm:flex"
                >
                  <SettingsIcon className="h-4 w-4" />
                </Link>

                {/* Desktop profile dropdown */}
                <div className="relative hidden lg:block">
                  <button
                    type="button"
                    aria-haspopup="true"
                    aria-expanded={openMenu === 'profile'}
                    aria-label="Account menu"
                    onClick={() => setOpenMenu(openMenu === 'profile' ? null : 'profile')}
                    className="flex items-center gap-2 rounded-xl border border-[#D3E6ED] bg-[#F0F8FB] px-2.5 py-1.5 transition hover:border-primary/40"
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full gradient-brand text-xs font-bold text-white">
                      {(user.name || 'U').slice(0, 1).toUpperCase()}
                    </span>
                    <span className="max-w-[104px] truncate text-xs font-semibold text-ink">{user.name || 'Account'}</span>
                    <ChevronDown className="h-3.5 w-3.5 text-muted" />
                  </button>
                  {openMenu === 'profile' && (
                    <div className="absolute right-0 top-full z-50 mt-2 w-56 rounded-2xl border border-[#CFE4EC] bg-white p-2 shadow-card">
                      <div className="border-b border-[#DCECF2] px-3 py-2.5">
                        <p className="truncate text-xs font-semibold text-ink">{user.name || 'Account'}</p>
                        {user.is_demo && <Badge tone="warning" className="mt-1.5">Demo account</Badge>}
                      </div>
                      <Link
                        to="/settings"
                        onClick={() => setOpenMenu(null)}
                        className="mt-1 flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-muted hover:bg-[#EAF5F8] hover:text-ink"
                      >
                        <UserRound className="h-4 w-4" /> Account &amp; security
                      </Link>
                      <Link
                        to="/settings"
                        onClick={() => setOpenMenu(null)}
                        className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-muted hover:bg-[#EAF5F8] hover:text-ink"
                      >
                        <SettingsIcon className="h-4 w-4" /> Settings
                      </Link>
                      <button
                        type="button"
                        onClick={() => void handleLogout()}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-error hover:bg-error/10"
                      >
                        <LogOut className="h-4 w-4" /> Log out
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      <div className="flex">
        {/* Desktop collapsible sidebar */}
        <aside
          className={`sticky top-16 hidden h-[calc(100vh-4rem)] shrink-0 flex-col border-r border-[#CFE4EC] bg-white/80 py-5 transition-all duration-200 lg:flex ${
            collapsed ? 'w-[74px] px-3' : 'w-[248px] px-4'
          }`}
        >
          <div className={`mb-4 flex items-center ${collapsed ? 'justify-center' : 'justify-between'}`}>
            {!collapsed && <span className="px-2 text-[11px] font-semibold uppercase tracking-wider text-muted">Workspace</span>}
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="rounded-lg p-1.5 text-muted hover:bg-primary/10 hover:text-primary"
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

        {/* Mobile/tablet hamburger drawer */}
        {drawerOpen && (
          <div
            className="fixed inset-0 z-[65] flex bg-ink/40 backdrop-blur-sm lg:hidden"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setDrawerOpen(false);
            }}
          >
            <aside className="flex h-full w-[min(300px,88vw)] flex-col border-r border-[#CFE4EC] bg-white p-4 shadow-card">
              <div className="mb-5 flex items-center justify-between">
                <Brand />
                <button
                  type="button"
                  aria-label="Close navigation menu"
                  onClick={() => setDrawerOpen(false)}
                  className="rounded-lg p-1.5 text-muted hover:bg-primary/10 hover:text-primary"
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
              <div className="mt-4 border-t border-[#DCECF2] pt-4">
                <p className="mb-2 truncate text-xs font-medium text-ink">{user?.name || 'Guest'}</p>
                <Button variant="outline" size="sm" fullWidth onClick={() => void handleLogout()} leftIcon={<LogOut className="h-3.5 w-3.5" />}>
                  Log out
                </Button>
              </div>
            </aside>
          </div>
        )}

        <main className="min-w-0 flex-1 px-3 pb-28 pt-5 sm:px-4 md:px-6 md:pb-10">
          <div className="mx-auto max-w-[1400px]">{children ?? <Outlet />}</div>
        </main>
      </div>

      {/* Mobile bottom navigation (stays clear of page content) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 flex items-center justify-around border-t border-[#CFE4EC] bg-white/95 px-1 py-2 backdrop-blur md:hidden"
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
