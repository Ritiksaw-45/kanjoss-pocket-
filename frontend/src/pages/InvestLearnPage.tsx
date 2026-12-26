import { useState, type FormEvent, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  AlertTriangle,
  BarChart3,
  Bot,
  BookOpen,
  CheckCircle2,
  Coins,
  GraduationCap,
  History,
  LayoutDashboard,
  Play,
  Plus,
  Search,
  Star,
  Target,
  TrendingDown,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../services/api';
import { useToast } from '../contexts/ToastContext';
import { useAsync } from '../hooks/useAsync';
import type {
  GameAccount,
  GameAction,
  GameHolding,
  GameTrade,
  Lesson,
  MarketData,
  MarketSearchResult,
  PortfolioExtended,
  Quiz,
  QuizAttemptResponse,
  WatchlistItem,
} from '../types';
import { MARKET_SYMBOLS } from '../utils/constants';
import { errorMessage, formatDateTime, formatINR, percent } from '../utils/money';
import { Badge, EmptyState, ErrorState, LoadingSpinner } from '../components/Feedback';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Input, Select } from '../components/FormFields';
import { SimpleLineChart } from '../components/Charts';
import { ProgressBar } from '../components/ProgressBar';
import { Modal } from '../components/Modal';

type Tab =
  | 'dashboard'
  | 'explore'
  | 'portfolio'
  | 'watchlist'
  | 'trade'
  | 'history'
  | 'learn'
  | 'quizzes'
  | 'chat';

const TABS: Array<{ id: Tab; label: string; icon: typeof BarChart3 }> = [
  { id: 'dashboard', label: 'Game Dashboard', icon: LayoutDashboard },
  { id: 'explore', label: 'Explore Stocks', icon: Search },
  { id: 'portfolio', label: 'My Portfolio', icon: Coins },
  { id: 'watchlist', label: 'Watchlist', icon: Star },
  { id: 'trade', label: 'Buy / Sell', icon: Wallet },
  { id: 'history', label: 'Trade History', icon: History },
  { id: 'learn', label: 'Learn Alchemy', icon: GraduationCap },
  { id: 'quizzes', label: 'Quizzes', icon: Target },
  { id: 'chat', label: 'AI Assistant', icon: Bot },
];

const tradeSchema = z.object({
  symbol: z.string().min(1, 'Choose a symbol'),
  action: z.enum(['buy', 'sell']),
  quantity: z.coerce.number().int().positive('Quantity must be a positive whole number'),
});

type TradeValues = z.infer<typeof tradeSchema>;

export function InvestLearnPage() {
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab') as Tab | null;
  const tab: Tab = TABS.some((t) => t.id === tabParam) ? tabParam! : 'dashboard';
  const setTab = (next: Tab) => setParams({ tab: next });

  const { showToast } = useToast();

  // ---- Account initialization & expense-plan check ----
  const accountState = useAsync<GameAccount>(() => api.getGameAccount(), []);
  const planCheckState = useAsync<{ plan_changed: boolean; message: string | null }>(() => api.expensePlanCheck(), []);

  const initAccount = async (force = false) => {
    try {
      await api.initGameAccount({ force_reinit: force });
      accountState.reload();
      planCheckState.reload();
      showToast('Virtual game account initialized.', 'success');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  };

  useEffect(() => {
    if (!accountState.data && !accountState.loading) {
      initAccount();
    }
  }, []);

  const planChanged = planCheckState.data?.plan_changed ?? false;
  const planMessage = planCheckState.data?.message ?? null;
  const [showPlanDialog, setShowPlanDialog] = useState(false);
  const [planDialogConfirming, setPlanDialogConfirming] = useState(false);

  const handlePlanReset = async () => {
    setPlanDialogConfirming(true);
    try {
      await api.initGameAccount({ force_reinit: true });
      setShowPlanDialog(false);
      setPlanDialogConfirming(false);
      accountState.reload();
      planCheckState.reload();
      showToast('Virtual game account reset with new available amount.', 'success');
    } catch (err) {
      setPlanDialogConfirming(false);
      showToast(errorMessage(err), 'error');
    }
  };

  // ---- Portfolio data ----
  const portfolioState = useAsync<PortfolioExtended>(() => api.getPortfolioExtended(), []);
  const holdingsState = useAsync<GameHolding[]>(() => api.getHoldings(), []);
  const tradesState = useAsync<GameTrade[]>(() => api.getGameTrades(50), []);
  const watchlistState = useAsync<WatchlistItem[]>(() => api.getWatchlist(), []);
  const symbolsState = useAsync<MarketSearchResult[]>(() => api.getMarketSymbols(), []);

  const [selectedSymbol, setSelectedSymbol] = useState<string>('RELIANCE');
  const [marketDataState, setMarketDataState] = useState<{
    data: MarketData | null;
    loading: boolean;
    error: string | null;
  }>({ data: null, loading: false, error: null });

  const fetchMarketData = useCallback(async (symbol: string) => {
    setMarketDataState({ data: null, loading: true, error: null });
    try {
      const data = await api.getMarket(symbol, '1mo');
      setMarketDataState({ data, loading: false, error: null });
    } catch (err) {
      setMarketDataState({ data: null, loading: false, error: errorMessage(err) });
    }
  }, []);

  useEffect(() => {
    fetchMarketData(selectedSymbol);
  }, [selectedSymbol, fetchMarketData]);

  // ---- Trade form ----
  const [tradeModalOpen, setTradeModalOpen] = useState(false);
  const [tradeSubmitting, setTradeSubmitting] = useState(false);
  const [tradeAction, setTradeAction] = useState<GameAction>('buy');
  const form = useForm<TradeValues>({
    resolver: zodResolver(tradeSchema),
    defaultValues: { symbol: 'RELIANCE', action: 'buy', quantity: 1 },
  });

  const holding = portfolioState.data?.holdings.find((h) => h.symbol === form.getValues().symbol);
  const maxQuantity = tradeAction === 'sell' && holding ? Math.floor(Number(holding.quantity)) : Infinity;

  const submitTrade = form.handleSubmit(async (values) => {
    setTradeSubmitting(true);
    try {
      const body = {
        symbol: values.symbol,
        action: values.action,
        quantity: String(values.quantity),
        idempotency_key: `game-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      };
      if (values.action === 'buy') {
        await api.buyStock(body);
      } else {
        await api.sellStock(body);
      }
      showToast(`Simulated ${values.action} of ${values.quantity} ${values.symbol} executed.`, 'success');
      portfolioState.reload();
      holdingsState.reload();
      tradesState.reload();
      setTradeModalOpen(false);
      form.reset({ symbol: values.symbol, action: values.action, quantity: 1 });
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setTradeSubmitting(false);
    }
  });

  // ---- Reset game dialog ----
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [resetConfirming, setResetConfirming] = useState(false);
  const [resetFirstConfirm, setResetFirstConfirm] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');

  const handleReset = async () => {
    setResetConfirming(true);
    try {
      await api.resetGame({ confirm: true });
      setResetDialogOpen(false);
      setResetConfirming(false);
      setResetFirstConfirm(false);
      portfolioState.reload();
      holdingsState.reload();
      tradesState.reload();
      showToast('Virtual game account reset — fresh start.', 'success');
    } catch (err) {
      setResetConfirming(false);
      showToast(errorMessage(err), 'error');
    }
  };

  // ---- Watchlist actions ----
  const [watchlistModalOpen, setWatchlistModalOpen] = useState(false);
  const [watchlistSymbol, setWatchlistSymbol] = useState('');

  const addWatchlist = async () => {
    try {
      await api.addToWatchlist({ symbol: watchlistSymbol.toUpperCase() });
      watchlistState.reload();
      setWatchlistModalOpen(false);
      setWatchlistSymbol('');
      showToast('Added to watchlist.', 'success');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  };

  const removeWatchlist = async (symbol: string) => {
    try {
      await api.removeFromWatchlist(symbol);
      watchlistState.reload();
      showToast('Removed from watchlist.', 'success');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  };

  // ---- Chatbot ----
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<{ role: 'user' | 'assistant'; content: string }[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatSending, setChatSending] = useState(false);

  const sendChat = async () => {
    if (!chatInput.trim()) return;
    const userMsg = chatInput.trim();
    setChatMessages((prev) => [...prev, { role: 'user', content: userMsg }]);
    setChatInput('');
    setChatSending(true);
    try {
      const res = await api.gameChat({ message: userMsg, language: 'en-IN' });
      setChatMessages((prev) => [...prev, { role: 'assistant', content: res.assistant_message }]);
    } catch (err) {
      setChatMessages((prev) => [
        ...prev,
        { role: 'assistant', content: errorMessage(err) },
      ]);
    } finally {
      setChatSending(false);
    }
  };

  const p = portfolioState.data;
  const acct = accountState.data;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Invest & Learn</h1>
        <p className="mt-1 text-sm text-muted">
          Virtual stock market simulation and financial learning. All trades are simulated — no real money, no real orders.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="primary">VIRTUAL / EDUCATIONAL ONLY</Badge>
        <Badge tone="neutral">DELAYED / HISTORICAL DATA</Badge>
      </div>

      {/* Tab navigation */}
      <div className="flex gap-1 overflow-x-auto rounded-xl border border-white/[0.06] bg-surface/70 p-1.5">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition ${
              tab === id ? 'bg-primary text-background' : 'text-muted hover:bg-white/[0.06] hover:text-ink'
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {tab === 'dashboard' && <GameDashboard acct={acct} p={p} symbolsState={symbolsState} marketData={marketDataState} setTab={setTab} />}
      {tab === 'explore' && <ExploreStocks symbolsState={symbolsState} selectedSymbol={selectedSymbol} setSelectedSymbol={setSelectedSymbol} />}
      {tab === 'portfolio' && <PortfolioView p={p} />}
      {tab === 'watchlist' && <WatchlistView watchlistState={watchlistState} symbolsState={symbolsState} addWatchlist={addWatchlist} removeWatchlist={removeWatchlist} watchlistModalOpen={watchlistModalOpen} setWatchlistModalOpen={setWatchlistModalOpen} watchlistSymbol={watchlistSymbol} setWatchlistSymbol={setWatchlistSymbol} />}
      {tab === 'trade' && (
        <Modal open={tradeModalOpen} onClose={() => setTradeModalOpen(false)} title="Simulated Buy / Sell" size="lg">
          <TradeView
            form={form}
            submitTrade={submitTrade}
            tradeSubmitting={tradeSubmitting}
            tradeAction={tradeAction}
            setTradeAction={setTradeAction}
            maxQuantity={maxQuantity}
            holding={holding}
            marketData={marketDataState}
            setTab={setTab}
          />
        </Modal>
      )}
      {tab === 'history' && <TradeHistoryView tradesState={tradesState} />}
      {tab === 'learn' && <LearnAlchemy lessonsState={useAsync<{ lessons: Lesson[] }>(() => api.getLessons(), [])} />}
      {tab === 'quizzes' && <QuizzesView />}
      {tab === 'chat' && <ChatView chatOpen={chatOpen} setChatOpen={setChatOpen} chatMessages={chatMessages} chatInput={chatInput} setChatInput={setChatInput} chatSending={chatSending} sendChat={sendChat} />}

      {/* Expense plan change dialog */}
      <Modal open={showPlanDialog && planChanged} onClose={() => setShowPlanDialog(false)} title="Expense plan changed" size="md">
        <p className="mb-4 leading-relaxed text-muted">{planMessage}</p>
        <p className="mb-4 text-xs text-warning">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning mr-2" />
          Resetting will permanently erase your virtual portfolio, holdings, and trade history. This cannot be undone.
        </p>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setShowPlanDialog(false)}>Keep Existing Game</Button>
          <Button variant="danger" loading={planDialogConfirming} onClick={handlePlanReset} disabled={planDialogConfirming}>
            Reset Game
          </Button>
        </div>
      </Modal>

      {/* Reset game dialog */}
      <Modal open={resetDialogOpen} onClose={() => setResetDialogOpen(false)} title="Reset Virtual Game Account" size="md">
        <p className="mb-4 leading-relaxed text-muted">
          This will close all virtual positions, clear your portfolio and trade history, and start a fresh game using
          your current available unplanned amount.
        </p>
        {!resetFirstConfirm ? (
          <>
            <p className="mb-4 text-xs text-warning">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning mr-2" />
              This action permanently erases your virtual portfolio and game history.
            </p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setResetDialogOpen(false)}>Cancel</Button>
              <Button variant="secondary" onClick={() => setResetFirstConfirm(true)}>I understand, continue</Button>
            </div>
          </>
        ) : (
          <div className="space-y-3">
            <p className="text-xs font-medium text-ink">Type "RESET" to confirm:</p>
            <Input
              value={resetConfirmText}
              onChange={(e) => setResetConfirmText(e.target.value.toUpperCase())}
              placeholder="RESET"
              className="w-32"
            />
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setResetFirstConfirm(false)}>Cancel</Button>
              <Button
                variant="danger"
                loading={resetConfirming}
                onClick={handleReset}
                disabled={resetConfirming || resetConfirmText !== 'RESET'}
              >
                Reset Game
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

/* ========================= Game Dashboard ========================= */

function GameDashboard({
  acct,
  p,
  symbolsState,
  marketData,
  setTab,
}: {
  acct: GameAccount | null | undefined;
  p: PortfolioExtended | null | undefined;
  symbolsState: { data: MarketSearchResult[] | null; loading: boolean; error: string | null };
  marketData: { data: MarketData | null; loading: boolean; error: string | null };
  setTab: (t: Tab) => void;
}) {
  const cash = acct?.cash ?? '0.00';
  const totalValue = p?.total_value ?? '0.00';
  const totalPnl = p?.total_pnl ?? '0.00';
  const pnlNum = Number(totalPnl);
  const holdingsCount = p?.holdings.length ?? 0;

  const latestClose = marketData.data?.points?.[marketData.data.points.length - 1]?.close ?? 0;

  return (
    <div className="space-y-5">
      {/* Top metrics */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <p className="text-xs text-muted">Virtual cash</p>
          <p className="mt-1.5 text-2xl font-bold tabular text-ink">{formatINR(cash)}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Total portfolio value</p>
          <p className="mt-1.5 text-2xl font-bold tabular text-ink">{formatINR(totalValue)}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Overall P&amp;L</p>
          <p className={`mt-1.5 text-2xl font-bold tabular ${pnlNum >= 0 ? 'text-success' : 'text-error'}`}>
            {pnlNum >= 0 ? '+' : ''}{formatINR(totalPnl)}
          </p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Holdings</p>
          <p className="mt-1.5 text-2xl font-bold tabular text-ink">{holdingsCount}</p>
        </Card>
      </div>

      {/* Market overview */}
      <Card title="Market overview" subtitle="Delayed / historical data for learning">
        <div className="grid gap-4 sm:grid-cols-3">
          {symbolsState.data?.slice(0, 6).map((s) => (
            <div key={s.symbol} className="rounded-xl border border-white/[0.06] bg-surface p-3">
              <p className="text-[11px] font-semibold text-ink">{s.symbol}</p>
              <p className="text-xs text-muted">{s.name}</p>
              <p className="mt-1 text-sm font-mono tabular text-ink">
                {marketData.data?.symbol === s.symbol ? formatINR(String(latestClose)) : '—'}
              </p>
            </div>
          ))}
        </div>
        {marketData.error && <p className="mt-3 text-[11px] text-error">{marketData.error}</p>}
      </Card>

      {/* Portfolio summary */}
      <Card title="Portfolio summary" subtitle="Your virtual positions at a glance">
        {p?.holdings.length === 0 ? (
          <EmptyState title="No holdings yet" description="Buy your first stock in the Buy / Sell tab." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-muted">
                <tr>
                  <th className="py-2.5 pr-3">Symbol</th>
                  <th className="py-2.5 pr-3 text-right">Qty</th>
                  <th className="py-2.5 pr-3 text-right">Avg price</th>
                  <th className="py-2.5 pr-3 text-right">Current</th>
                  <th className="py-2.5 text-right">Value</th>
                  <th className="py-2.5 text-right">P&amp;L</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] tabular">
                {p?.holdings.map((h) => {
                  const pnlNum = Number(h.unrealized_pnl);
                  return (
                    <tr key={h.symbol}>
                      <td className="py-3 pr-3 font-semibold text-ink">{h.symbol}</td>
                      <td className="py-3 pr-3 text-right">{h.quantity}</td>
                      <td className="py-3 pr-3 text-right">{formatINR(h.avg_price)}</td>
                      <td className="py-3 pr-3 text-right">{formatINR(h.current_price)}</td>
                      <td className="py-3 text-right font-semibold text-ink">{formatINR(h.current_value)}</td>
                      <td className={`py-3 text-right font-semibold ${pnlNum >= 0 ? 'text-success' : 'text-error'}`}>
                        {pnlNum >= 0 ? '+' : ''}{formatINR(h.unrealized_pnl)} ({h.unrealized_pnl_pct.toFixed(1)}%)
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Quick actions */}
      <Card title="Quick actions" subtitle="Start trading or learning">
        <div className="grid gap-3 sm:grid-cols-3">
          <Button fullWidth variant="primary" leftIcon={<Plus className="h-4 w-4" />} onClick={() => void setTab('trade')}>
            Buy Stock
          </Button>
          <Button fullWidth variant="outline" leftIcon={<TrendingDown className="h-4 w-4" />} onClick={() => void setTab('trade')}>
            Sell Stock
          </Button>
          <Button fullWidth variant="secondary" leftIcon={<Play className="h-4 w-4" />} onClick={() => void setTab('learn')}>
            Learn Alchemy
          </Button>
        </div>
      </Card>
    </div>
  );
}

/* ========================= Explore Stocks ========================= */

function ExploreStocks({
  symbolsState,
  selectedSymbol,
  setSelectedSymbol,
}: {
  symbolsState: { data: MarketSearchResult[] | null; loading: boolean; error: string | null };
  selectedSymbol: string;
  setSelectedSymbol: (s: string) => void;
}) {
  const [searchQuery, setSearchQuery] = useState('');

  const symbols = symbolsState.data ?? [];
  const filtered = symbols.filter(
    (s) =>
      s.symbol.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.name.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  return (
    <div className="space-y-5">
      <div className="flex gap-2">
        <Input
          placeholder="Search stocks (e.g. RELIANCE, TCS)"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          leftAdornment={<Search className="h-4 w-4 shrink-0" />}
          className="flex-1 max-w-md"
        />
      </div>

      {filtered.length === 0 ? (
        <EmptyState title="No stocks found" description="Try a different search term." />
      ) : (
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {filtered.map((s) => {
            const isSelected = s.symbol === selectedSymbol;
            return (
              <button
                key={s.symbol}
                type="button"
                onClick={() => setSelectedSymbol(s.symbol)}
                className={`flex flex-col gap-2 rounded-xl border p-3 transition ${
                  isSelected ? 'border-primary bg-primary/10' : 'border-white/[0.06] hover:border-primary/40 hover:bg-white/[0.04]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-ink">{s.symbol}</span>
                  <Badge tone="neutral">{s.exchange}</Badge>
                </div>
                <p className="text-xs text-muted">{s.name}</p>
                <p className="mt-1 text-[11px] font-mono text-muted">{s.currency}</p>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ========================= Portfolio View ========================= */

function PortfolioView({
  p,
}: {
  p: PortfolioExtended | null | undefined;
}) {
  if (!p) return <LoadingSpinner />;

  const totalPnlNum = Number(p.total_pnl);

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <p className="text-xs text-muted">Virtual cash</p>
          <p className="mt-1.5 text-2xl font-bold tabular text-ink">{formatINR(p.cash)}</p>
          <p className="mt-1 text-[10px] text-muted">Available to invest</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Total invested</p>
          <p className="mt-1.5 text-2xl font-bold tabular text-ink">{formatINR(p.total_invested)}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Total portfolio value</p>
          <p className="mt-1.5 text-2xl font-bold tabular text-ink">{formatINR(p.total_value)}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Overall P&amp;L</p>
          <p className={`mt-1.5 text-2xl font-bold tabular ${totalPnlNum >= 0 ? 'text-success' : 'text-error'}`}>
            {totalPnlNum >= 0 ? '+' : ''}{formatINR(p.total_pnl)} ({p.total_pnl_pct.toFixed(1)}%)
          </p>
        </Card>
      </div>

      <Card title="Current holdings" subtitle="Your virtual stock positions">
        {p.holdings.length === 0 ? (
          <EmptyState title="No holdings yet" description="Buy stocks in the Buy / Sell tab to build your portfolio." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-muted">
                <tr>
                  <th className="py-2.5 pr-3">Symbol</th>
                  <th className="py-2.5 pr-3 text-right">Qty</th>
                  <th className="py-2.5 pr-3 text-right">Avg price</th>
                  <th className="py-2.5 pr-3 text-right">Current</th>
                  <th className="py-2.5 text-right">Value</th>
                  <th className="py-2.5 text-right">Unrealized P&amp;L</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] tabular">
                {p?.holdings.map((h) => {
                  const pnlNum = Number(h.unrealized_pnl);
                  return (
                    <tr key={h.symbol}>
                      <td className="py-3 pr-3 font-semibold text-ink">{h.symbol}</td>
                      <td className="py-3 pr-3 text-right">{h.quantity}</td>
                      <td className="py-3 pr-3 text-right">{formatINR(h.avg_price)}</td>
                      <td className="py-3 pr-3 text-right">{formatINR(h.current_price)}</td>
                      <td className="py-3 text-right font-semibold text-ink">{formatINR(h.current_value)}</td>
                      <td className={`py-3 text-right font-semibold ${pnlNum >= 0 ? 'text-success' : 'text-error'}`}>
                        {pnlNum >= 0 ? '+' : ''}{formatINR(h.unrealized_pnl)} ({h.unrealized_pnl_pct.toFixed(1)}%)
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {p.recent_trades.length > 0 && (
        <Card title="Recent trades" subtitle="Your latest simulated buy/sell orders">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-muted">
                <tr>
                  <th className="py-2.5 pr-3">Reference</th>
                  <th className="py-2.5 pr-3 text-right">Symbol</th>
                  <th className="py-2.5 pr-3 text-right">Action</th>
                  <th className="py-2.5 pr-3 text-right">Qty</th>
                  <th className="py-2.5 pr-3 text-right">Price</th>
                  <th className="py-2.5 text-right">Total</th>
                  <th className="py-2.5 text-right">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] tabular">
                {p.recent_trades.map((t) => (
                  <tr key={t.reference}>
                    <td className="py-3 pr-3 text-xs text-muted font-mono">{t.reference}</td>
                    <td className="py-3 pr-3 text-right font-semibold text-ink">{t.symbol}</td>
                    <td className="py-3 pr-3 text-right">
                      <Badge tone={t.action === 'buy' ? 'success' : 'error'}>{t.action.toUpperCase()}</Badge>
                    </td>
                    <td className="py-3 pr-3 text-right">{t.quantity}</td>
                    <td className="py-3 pr-3 text-right">{formatINR(t.price)}</td>
                    <td className="py-3 text-right font-semibold text-ink">{formatINR(t.total)}</td>
                    <td className="py-3 text-right text-[11px] text-muted">{formatDateTime(t.executed_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

/* ========================= Watchlist View ========================= */

function WatchlistView({
  watchlistState,
  symbolsState,
  addWatchlist,
  removeWatchlist,
  watchlistModalOpen,
  setWatchlistModalOpen,
  watchlistSymbol,
  setWatchlistSymbol,
}: {
  watchlistState: { data: WatchlistItem[] | null; loading: boolean; error: string | null };
  symbolsState: { data: MarketSearchResult[] | null; loading: boolean; error: string | null };
  addWatchlist: () => void;
  removeWatchlist: (symbol: string) => void;
  watchlistModalOpen: boolean;
  setWatchlistModalOpen: (v: boolean) => void;
  watchlistSymbol: string;
  setWatchlistSymbol: (v: string) => void;
}) {
  const watchlist = watchlistState.data ?? [];
  const allSymbols = symbolsState.data ?? [];

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => setWatchlistModalOpen(true)} leftIcon={<Plus className="h-4 w-4" />}>
          Add to watchlist
        </Button>
      </div>

      {watchlist.length === 0 ? (
        <EmptyState title="Watchlist is empty" description="Add stocks you want to follow." />
      ) : (
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {watchlist.map((item) => {
            const symbolInfo = allSymbols.find((s) => s.symbol === item.symbol);
            return (
              <Card key={item.symbol} className="p-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-semibold text-ink">{item.symbol}</span>
                  <button
                    type="button"
                    onClick={() => removeWatchlist(item.symbol)}
                    className="rounded-lg p-1 text-muted hover:text-error hover:bg-error/10"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                {symbolInfo && <p className="text-xs text-muted">{symbolInfo.name}</p>}
                <p className="mt-1 text-[11px] font-mono text-muted">{symbolInfo?.exchange ?? ''}</p>
              </Card>
            );
          })}
        </div>
      )}

      <Modal open={watchlistModalOpen} onClose={() => setWatchlistModalOpen(false)} title="Add to watchlist" size="sm">
        <Input
          label="Symbol"
          value={watchlistSymbol}
          onChange={(e) => setWatchlistSymbol(e.target.value.toUpperCase())}
          placeholder="e.g. RELIANCE"
        />
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setWatchlistModalOpen(false)}>Cancel</Button>
          <Button variant="primary" disabled={!watchlistSymbol} onClick={addWatchlist}>Add</Button>
        </div>
      </Modal>
    </div>
  );
}

/* ========================= Trade View ========================= */

function TradeView({
  form,
  submitTrade,
  tradeSubmitting,
  tradeAction,
  setTradeAction,
  maxQuantity,
  holding,
  marketData,
  setTab,
}: {
  form: ReturnType<typeof useForm<z.infer<typeof tradeSchema>>>;
  submitTrade: (e: FormEvent) => void;
  tradeSubmitting: boolean;
  tradeAction: GameAction;
  setTradeAction: (v: GameAction) => void;
  maxQuantity: number;
  holding: { quantity: string; current_price: string } | undefined;
  marketData: { data: MarketData | null; loading: boolean; error: string | null };
  setTab: (t: Tab) => void;
}) {
  const latestPrice = marketData.data?.points?.[marketData.data.points.length - 1]?.close ?? 0;
  const quantityNum = Number(form.getValues().quantity);
  const total = quantityNum * Number(latestPrice);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Select
          label="Symbol"
          options={MARKET_SYMBOLS.map((s) => ({ value: s, label: s }))}
          value={form.getValues().symbol}
          onChange={(e) => {
            form.setValue('symbol', e.target.value);
          }}
          error={form.formState.errors.symbol?.message}
        />
        <Select
          label="Action"
          options={[
            { value: 'buy', label: 'Buy (virtual)' },
            { value: 'sell', label: 'Sell (virtual)' },
          ]}
          value={tradeAction}
          onChange={(e) => {
            setTradeAction(e.target.value as GameAction);
            form.setValue('action', e.target.value as GameAction);
          }}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          type="number"
          min={1}
          max={maxQuantity}
          label="Quantity"
          error={form.formState.errors.quantity?.message}
          {...form.register('quantity')}
        />
        <Input
          type="number"
          step="0.01"
          min="0.01"
          label="Est. price (₹, delayed)"
          defaultValue={String(latestPrice)}
          readOnly
          className="bg-surface/50"
        />
      </div>

      <div className="rounded-xl border border-white/[0.06] bg-surface/60 p-3">
        <div className="flex justify-between text-sm">
          <span className="text-muted">Estimated total</span>
          <span className="font-semibold text-ink">{formatINR(String(total))}</span>
        </div>
        <div className="flex justify-between text-sm mt-1">
          <span className="text-muted">Virtual cash after trade</span>
          <span className={`font-semibold ${tradeAction === 'buy' ? 'text-error' : 'text-success'}`}>
            {formatINR(String(Math.max(0, 10000 - total)))}
          </span>
        </div>
        {tradeAction === 'buy' && total > 10000 ? (
          <p className="mt-2 text-[11px] text-error">Insufficient virtual cash for this purchase.</p>
        ) : null}
        {tradeAction === 'sell' && holding && quantityNum > maxQuantity ? (
          <p className="mt-2 text-[11px] text-error">You only own {holding.quantity} shares of {form.getValues().symbol}.</p>
        ) : null}
      </div>

      <p className="text-[11px] leading-relaxed text-muted">
        Simulated trades use delayed market data and do not replicate actual exchange execution. No real money moves.
      </p>

      <div className="flex gap-2">
        <Button variant="outline" onClick={() => void setTab('portfolio')}>Cancel</Button>
        <Button
          variant="primary"
          loading={tradeSubmitting}
          onClick={(e) => void submitTrade(e as FormEvent)}
          disabled={tradeSubmitting || quantityNum <= 0}
        >
          Confirm {tradeAction === 'buy' ? 'Buy' : 'Sell'}
        </Button>
      </div>
    </div>
  );
}

/* ========================= Trade History View ========================= */

function TradeHistoryView({ tradesState }: { tradesState: { data: GameTrade[] | null; loading: boolean; error: string | null } }) {
  if (tradesState.loading && !tradesState.data) return <LoadingSpinner />;
  const trades = tradesState.data ?? [];

  return (
    <div className="space-y-5">
      <Card title="Trade history" subtitle="All simulated buy/sell orders">
        {trades.length === 0 ? (
          <EmptyState title="No trades yet" description="Execute your first simulated trade to see history here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-muted">
                <tr>
                  <th className="py-2.5 pr-3">Reference</th>
                  <th className="py-2.5 pr-3 text-right">Symbol</th>
                  <th className="py-2.5 pr-3 text-right">Action</th>
                  <th className="py-2.5 pr-3 text-right">Qty</th>
                  <th className="py-2.5 pr-3 text-right">Price</th>
                  <th className="py-2.5 text-right">Total</th>
                  <th className="py-2.5 text-right">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] tabular">
                {trades.map((t) => (
                  <tr key={t.reference}>
                    <td className="py-3 pr-3 text-xs text-muted font-mono">{t.reference}</td>
                    <td className="py-3 pr-3 text-right font-semibold text-ink">{t.symbol}</td>
                    <td className="py-3 pr-3 text-right">
                      <Badge tone={t.action === 'buy' ? 'success' : 'error'}>{t.action.toUpperCase()}</Badge>
                    </td>
                    <td className="py-3 pr-3 text-right">{t.quantity}</td>
                    <td className="py-3 pr-3 text-right">{formatINR(t.price)}</td>
                    <td className="py-3 text-right font-semibold text-ink">{formatINR(t.total)}</td>
                    <td className="py-3 text-right text-[11px] text-muted">{formatDateTime(t.executed_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

/* ========================= Learn Alchemy ========================= */

function LearnAlchemy({ lessonsState }: { lessonsState: { data: { lessons: Lesson[] } | null; loading: boolean; error: string | null } }) {
  if (lessonsState.loading && !lessonsState.data) return <LoadingSpinner />;
  const lessons = lessonsState.data?.lessons ?? [];
  const [selected, setSelected] = useState<number | string | null>(lessons[0]?.id ?? null);

  const active = lessons.find((l) => l.id === selected) ?? lessons[0];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/35 bg-warning/10 px-4 py-3 text-xs text-warning">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        <span>
          <strong>Past patterns do not predict future prices.</strong> These examples are for education only, not investment advice.
        </span>
      </div>

      <div className="grid gap-5 lg:grid-cols-[300px_1fr]">
        <Card title={`Lessons (${lessons.length})`} padded={false}>
          <ul className="divide-y divide-white/[0.06]">
            {lessons.map((lesson, i) => (
              <li key={lesson.id}>
                <button
                  type="button"
                  onClick={() => setSelected(lesson.id)}
                  className={`w-full px-5 py-3.5 text-left transition ${
                    active?.id === lesson.id ? 'bg-primary/10 text-primary-soft' : 'text-muted hover:bg-white/[0.04] hover:text-ink'
                  }`}
                >
                  <span className="text-[10px] font-semibold uppercase tracking-wider opacity-70">Level {i + 1}</span>
                  <span className="mt-0.5 block text-sm font-semibold text-ink">{lesson.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </Card>

        {active && (
          <Card title={active.title} subtitle={`Topic: ${active.topic}`} icon={<BookOpen className="h-5 w-5" />}>
            <p className="text-sm font-medium text-ink">{active.summary}</p>
            <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-muted">{active.content}</p>
            {active.chart_points.length > 0 && (
              <div className="mt-5 rounded-xl border border-white/[0.06] bg-surface/40 p-3">
                <p className="mb-2 text-[11px] font-medium text-muted">Historical example chart</p>
                <SimpleLineChart
                  data={active.chart_points.map((p) => ({ date: p.date, value: Number(p.close) }))}
                  label="Historical close"
                  money
                  height={220}
                />
              </div>
            )}
            <div className="mt-4 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-xs leading-relaxed text-warning">
              <strong>Caution:</strong> {active.caution || 'Past patterns do not predict future prices.'}
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}

/* ========================= Quizzes ========================= */

function QuizzesView() {
  const state = useAsync<{ quizzes: Quiz[] }>(() => api.getQuizzes(), []);
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [attempt, setAttempt] = useState<QuizAttemptResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [answeredCount, setAnsweredCount] = useState(0);
  const [correctCount, setCorrectCount] = useState(0);

  const quizzes = state.data?.quizzes ?? [];
  const quiz = quizzes[index];

  const submit = async () => {
    if (!quiz || selected === null) return;
    setBusy(true);
    try {
      const result = await api.attemptQuiz({ quiz_id: quiz.id, selected_index: selected });
      setAttempt(result);
      setAnsweredCount((n) => n + 1);
      if (result.correct) setCorrectCount((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  if (state.loading && !state.data) return <LoadingSpinner />;
  if (state.error && !state.data) return <ErrorState message={state.error} onRetry={state.reload} />;
  if (!quiz) return <Card><EmptyState title="No quizzes available" /></Card>;

  return (
    <div className="space-y-5">
      <Card title="Quiz progress" subtitle="Explanations appear after you answer">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ProgressBar value={quizzes.length ? (answeredCount / quizzes.length) * 100 : 0} label={`${answeredCount} of ${quizzes.length} answered`} />
          <Badge tone="success">{correctCount} correct</Badge>
        </div>
        {attempt && <p className="mt-2 text-xs text-muted">Latest server progress: {percent(attempt.progress_pct, 0)}</p>}
      </Card>

      <Card title={`Question ${index + 1} of ${quizzes.length}`} subtitle={`Topic: ${quiz.topic}`} icon={<GraduationCap className="h-5 w-5" />}>
        <p className="text-base font-semibold text-ink">{quiz.question}</p>
        <div className="mt-4 space-y-2">
          {quiz.options.map((option: string, i: number) => {
            const isCorrect = attempt && i === attempt.correct_index;
            const isSelected = selected === i;
            return (
              <button
                key={i}
                type="button"
                disabled={Boolean(attempt)}
                onClick={() => setSelected(i)}
                className={`flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left text-sm transition ${
                  isCorrect
                    ? 'border-success/60 bg-success/15 text-ink'
                    : attempt && isSelected && !attempt.correct
                      ? 'border-error/60 bg-error/15 text-ink'
                      : isSelected
                        ? 'border-primary bg-primary/15 text-ink'
                        : 'border-white/10 bg-surface/60 text-muted hover:border-primary/40 hover:text-ink'
                }`}
              >
                <span>{option}</span>
                {isCorrect && <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />}
                {attempt && isSelected && !attempt.correct && <XCircle className="h-4 w-4 shrink-0 text-error" />}
              </button>
            );
          })}
        </div>

        {attempt && (
          <div className={`mt-4 rounded-xl border p-4 text-xs leading-relaxed ${attempt.correct ? 'border-success/40 bg-success/10 text-ink' : 'border-warning/40 bg-warning/10 text-ink'}`}>
            <p className="font-semibold">{attempt.correct ? 'Correct!' : 'Not quite.'}</p>
            <p className="mt-1 text-muted">{attempt.explanation}</p>
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
          <Button variant="ghost" size="sm" disabled={index === 0} onClick={() => { setIndex(index - 1); setSelected(null); setAttempt(null); }}>
            Previous
          </Button>
          <div className="flex gap-2">
            {!attempt ? (
              <Button disabled={selected === null} loading={busy} onClick={() => void submit()}>Check answer</Button>
            ) : (
              <Button onClick={() => {
                if (index < quizzes.length - 1) {
                  setIndex(index + 1);
                  setSelected(null);
                  setAttempt(null);
                } else {
                  setIndex(0);
                  setSelected(null);
                  setAttempt(null);
                }
              }}>
                {index < quizzes.length - 1 ? 'Next question' : 'Back to first'}
              </Button>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}

/* ========================= AI Assistant Chat ========================= */

function ChatView({
  chatOpen,
  setChatOpen,
  chatMessages,
  chatInput,
  setChatInput,
  chatSending,
  sendChat,
}: {
  chatOpen: boolean;
  setChatOpen: (v: boolean) => void;
  chatMessages: { role: 'user' | 'assistant'; content: string }[];
  chatInput: string;
  setChatInput: (v: string) => void;
  chatSending: boolean;
  sendChat: () => void;
}) {
  return (
    <Modal open={chatOpen} onClose={() => setChatOpen(false)} title="AI Learning Assistant" size="lg">
      <div className="flex flex-col h-[600px]">
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {chatMessages.length === 0 ? (
            <div className="text-center text-muted">
              <p>Ask me about stocks, candlesticks, portfolios, or any financial concept.</p>
              <p className="mt-2 text-[11px]">I'm an educational assistant — not a financial advisor.</p>
            </div>
          ) : (
            chatMessages.map((m, i) => (
              <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[80%] rounded-xl p-3 ${
                  m.role === 'user' ? 'bg-primary text-background' : 'bg-surface text-ink border border-white/[0.06]'
                }`}>
                  <p className="text-sm leading-relaxed">{m.content}</p>
                </div>
              </div>
            ))
          )}
          {chatSending && <div className="flex justify-center"><LoadingSpinner /></div>}
        </div>
        <div className="border-t border-white/[0.06] p-3">
          <div className="flex gap-2">
            <Input
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && sendChat()}
              placeholder="Ask about stocks, candlesticks, portfolios..."
              className="flex-1"
            />
            <Button variant="primary" loading={chatSending} onClick={sendChat} disabled={!chatInput.trim() || chatSending}>
              Send
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
