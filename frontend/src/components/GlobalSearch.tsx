import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, X } from 'lucide-react';
import { api } from '../services/api';
import type { Transaction } from '../types';
import { formatDate, formatINR } from '../utils/money';

export function GlobalSearch() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setError(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const data = await api.getWalletHistory({ q: trimmed });
        setResults((data.items ?? []).slice(0, 8));
        setOpen(true);
      } catch (err) {
        if (!controller.signal.aborted) {
          setError('Search unavailable right now.');
          setResults([]);
          setOpen(true);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 300);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  return (
    <div ref={containerRef} className="relative w-full max-w-md">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder="Search transactions…"
          aria-label="Global transaction search"
          className="input-base py-2 pl-9 pr-9 text-xs"
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setQuery('');
              setOpen(false);
            }}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {open && query.trim() && (
        <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 overflow-hidden rounded-xl border border-white/10 bg-card shadow-card">
          <div className="flex items-center justify-between border-b border-white/[0.06] px-3.5 py-2 text-[11px] text-muted">
            <span>{loading ? 'Searching…' : `${results.length} matching transaction${results.length === 1 ? '' : 's'}`}</span>
            <Link to={`/transactions?q=${encodeURIComponent(query.trim())}`} onClick={() => setOpen(false)} className="text-primary hover:underline">
              View all
            </Link>
          </div>
          {error ? (
            <p className="px-3.5 py-3 text-xs text-error">{error}</p>
          ) : !loading && results.length === 0 ? (
            <p className="px-3.5 py-3 text-xs text-muted">No transactions match “{query.trim()}”.</p>
          ) : (
            <ul className="max-h-72 overflow-y-auto divide-y divide-white/[0.05]">
              {results.map((t) => (
                <li key={t.id}>
                  <Link
                    to={`/transactions?q=${encodeURIComponent(query.trim())}`}
                    onClick={() => setOpen(false)}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 transition hover:bg-white/[0.04]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-ink">{t.description || t.category}</p>
                      <p className="text-[11px] text-muted">
                        {t.category} · {formatDate(t.date)}
                      </p>
                    </div>
                    <span className={`shrink-0 text-xs font-semibold tabular ${t.type === 'income' ? 'text-success' : 'text-ink'}`}>
                      {t.type === 'income' ? '+' : '−'}{formatINR(t.amount)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
