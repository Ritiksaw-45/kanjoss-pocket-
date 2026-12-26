import { useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { useNotifications } from '../hooks/useMayuraChat';
import { Badge } from './Feedback';
import { Button } from './Button';
import { formatDateTime } from '../utils/money';

export function NotificationBell() {
  const { items, loading, error, reload, markRead, markAllRead } = useNotifications();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const unread = items.filter((n) => !n.is_read).length;

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
        onClick={() => setOpen((v) => !v)}
        className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-surface text-muted transition hover:text-ink"
      >
        <Bell className="h-4 w-4" />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-background">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-[calc(100%+8px)] z-50 w-[min(360px,calc(100vw-2rem))] overflow-hidden rounded-xl border border-white/10 bg-card shadow-card">
          <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-ink">Notifications</h3>
              <Badge tone={unread ? 'primary' : 'neutral'}>{unread} unread</Badge>
            </div>
            <Button
              size="sm"
              variant="ghost"
              disabled={unread === 0 || busy}
              leftIcon={<CheckCheck className="h-3.5 w-3.5" />}
              onClick={async () => {
                setBusy(true);
                try {
                  await markAllRead();
                } finally {
                  setBusy(false);
                }
              }}
            >
              Mark all read
            </Button>
          </div>
          <div className="max-h-80 overflow-y-auto">
            {loading ? (
              <p className="px-4 py-6 text-center text-xs text-muted">Loading notifications…</p>
            ) : error ? (
              <div className="px-4 py-5 text-center text-xs text-error">
                <p>{error}</p>
                <button type="button" onClick={() => void reload()} className="mt-2 text-primary underline">
                  Retry
                </button>
              </div>
            ) : items.length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-muted">You are all caught up.</p>
            ) : (
              <ul className="divide-y divide-white/[0.05]">
                {items.map((n) => (
                  <li key={n.id} className={`px-4 py-3 ${n.is_read ? 'opacity-70' : 'bg-primary/[0.04]'}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-ink">{n.title}</p>
                        <p className="mt-0.5 text-xs leading-relaxed text-muted">{n.message}</p>
                        <p className="mt-1 text-[10px] text-muted/70">{formatDateTime(n.created_at)}</p>
                      </div>
                      {!n.is_read && (
                        <button
                          type="button"
                          onClick={() => void markRead(n.id)}
                          className="shrink-0 text-[11px] font-medium text-primary hover:underline"
                        >
                          Mark read
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
