import { useState, type FormEvent, useEffect, useRef } from 'react';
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
  Minus,
  Play,
  Plus,
  RotateCcw,
  Search,
  Send,
  Star,
  Target,
  Lock,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../services/api';
import { useToast } from '../contexts/ToastContext';
import { useAsync, type AsyncState } from '../hooks/useAsync';
import type {
  GameAccount,
  GameAction,
  GameChatResponse,
  GameHolding,
  GameTrade,
  LanguageCode,
  Lesson,
  MarketData,
  MarketQuote,
  MarketSearchResult,
  PortfolioExtended,
  Quiz,
  QuizAttemptResponse,
  WatchlistItem,
  AlchemyResponse,
  AlchemyQuizResult,
  GameChatTreeOption,
} from '../types';
import { LANGUAGES } from '../utils/constants';
import { errorMessage, formatDateTime, formatINR, percent } from '../utils/money';
import { Badge, EmptyState, ErrorState, LoadingSpinner } from '../components/Feedback';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Input, Select } from '../components/FormFields';
import { SimpleLineChart } from '../components/Charts';
import { ProgressBar } from '../components/ProgressBar';
import { Modal } from '../components/Modal';
import { KanjoosMascot } from '../components/KanjoosMascot';
import { LessonTrendChart, normalizeTrendPoints, trendDirection } from '../components/LessonTrendChart';

type Tab =
  | 'dashboard'
  | 'explore'
  | 'portfolio'
  | 'watchlist'
  | 'trade'
  | 'history'
  | 'learn'
  | 'alchemy'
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
  { id: 'alchemy', label: 'Alchemy Path', icon: BookOpen },
  { id: 'quizzes', label: 'Quizzes', icon: Target },
  { id: 'chat', label: 'AI Assistant', icon: Bot },
];

const RANGES = ['1mo', '3mo', '6mo', '1y', '2y'] as const;
type RangeKey = (typeof RANGES)[number];

const RANGE_LABELS: Record<RangeKey, string> = {
  '1mo': '1 month',
  '3mo': '3 months',
  '6mo': '6 months',
  '1y': '1 year',
  '2y': '2 years',
};

const FALLBACK_STOCKS: Array<{ symbol: string; name: string }> = [
  { symbol: 'RELIANCE', name: 'Reliance Industries' },
  { symbol: 'TCS', name: 'Tata Consultancy Services' },
  { symbol: 'HDFCBANK', name: 'HDFC Bank' },
  { symbol: 'INFY', name: 'Infosys' },
  { symbol: 'NIFTY', name: 'NIFTY 50 Index' },
  { symbol: 'SENSEX', name: 'BSE SENSEX Index' },
];

const tradeSchema = z.object({
  symbol: z.string().min(1, 'Choose a symbol'),
  action: z.enum(['buy', 'sell']),
  quantity: z.coerce.number().int().positive('Quantity must be a positive whole number'),
});

type TradeValues = z.infer<typeof tradeSchema>;

const CHAT_SUGGESTIONS = [
  'What is a stock?',
  'How does the virtual trading game work?',
  'Summarize my virtual portfolio.',
  'Why is the market data delayed?',
  'What is diversification?',
];

function priceOf(quote: MarketQuote | undefined): string | null {
  return quote?.price != null ? String(quote.price) : null;
}

export function InvestLearnPage() {
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab') as Tab | null;
  const tab: Tab = TABS.some((t) => t.id === tabParam) ? tabParam! : 'dashboard';
  const setTab = (next: Tab) => setParams({ tab: next });

  const { showToast } = useToast();

  // ---- All data hooks are unconditionally called at the top level ----
  const accountState = useAsync<GameAccount>(() => api.getGameAccount(), []);
  const planCheckState = useAsync(() => api.expensePlanCheck(), []);
  const portfolioState = useAsync<PortfolioExtended>(() => api.getPortfolioExtended(), []);
  const holdingsState = useAsync<GameHolding[]>(() => api.getHoldings(), []);
  const tradesState = useAsync<GameTrade[]>(() => api.getGameTrades(50), []);
  const watchlistState = useAsync<WatchlistItem[]>(() => api.getWatchlist(), []);
  const symbolsState = useAsync<MarketSearchResult[]>(() => api.getMarketSymbols(), []);
  const quotesState = useAsync<MarketQuote[]>(() => api.getMarketQuotes(), []);
  const lessonsState = useAsync<{ lessons: Lesson[] }>(() => api.getLessons(), []);

  const [selectedSymbol, setSelectedSymbol] = useState<string>('RELIANCE');
  const [selectedRange, setSelectedRange] = useState<RangeKey>('1mo');
  const marketDataState = useAsync<MarketData>(
    () => api.getMarket(selectedSymbol, selectedRange),
    [selectedSymbol, selectedRange],
  );

  const refreshAll = () => {
    accountState.reload();
    planCheckState.reload();
    portfolioState.reload();
    holdingsState.reload();
    tradesState.reload();
    watchlistState.reload();
    quotesState.reload();
  };

  // ---- Expense plan change detection (never auto-reset) ----
  const [planDialogOpen, setPlanDialogOpen] = useState(false);
  const [planStep2, setPlanStep2] = useState(false);
  const [planConfirmText, setPlanConfirmText] = useState('');
  const [planBusy, setPlanBusy] = useState(false);
  const [planDismissedVersion, setPlanDismissedVersion] = useState<number | null>(null);

  const planChanged = planCheckState.data?.plan_changed ?? false;
  const planVersion = planCheckState.data?.expense_plan_version ?? 0;
  const planMessage = planCheckState.data?.message ?? null;

  useEffect(() => {
    if (planChanged && planDismissedVersion !== planVersion) {
      setPlanDialogOpen(true);
      setPlanStep2(false);
      setPlanConfirmText('');
    }
  }, [planChanged, planVersion, planDismissedVersion]);

  const keepExistingGame = async () => {
    setPlanBusy(true);
    try {
      await api.acknowledgeExpensePlanChange();
      setPlanDismissedVersion(planVersion);
      setPlanDialogOpen(false);
      setPlanStep2(false);
      showToast('Kept your existing virtual game. No positions were changed.', 'success');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setPlanBusy(false);
    }
  };

  const resetForNewPlan = async () => {
    setPlanBusy(true);
    try {
      await api.initGameAccount({ force_reinit: true });
      await api.acknowledgeExpensePlanChange();
      setPlanDismissedVersion(planVersion);
      setPlanDialogOpen(false);
      setPlanStep2(false);
      setPlanConfirmText('');
      refreshAll();
      showToast('Virtual game reset to your new available amount.', 'success');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setPlanBusy(false);
    }
  };

  // ---- Trade form ----
  const [tradeAction, setTradeAction] = useState<GameAction>('buy');
  const [tradeSubmitting, setTradeSubmitting] = useState(false);
  const form = useForm<TradeValues>({
    resolver: zodResolver(tradeSchema),
    defaultValues: { symbol: 'RELIANCE', action: 'buy', quantity: 1 },
  });

  const formSymbol = form.watch('symbol');
  const formQuantity = Number(form.watch('quantity')) || 0;
  const quoteBySymbol = new Map((quotesState.data ?? []).map((q) => [q.symbol, q]));
  const selectedQuote = quoteBySymbol.get(formSymbol);
  const latestPrice = Number(priceOf(selectedQuote) ?? marketDataState.data?.points?.slice(-1)[0]?.close ?? 0);
  const holding = portfolioState.data?.holdings.find((h) => h.symbol === formSymbol);
  const maxQuantity = tradeAction === 'sell' && holding ? Math.floor(Number(holding.quantity)) : Infinity;
  const cash = Number(accountState.data?.cash ?? portfolioState.data?.cash ?? 0);
  const estimatedTotal = formQuantity * latestPrice;

  const submitTrade = form.handleSubmit(async (values) => {
    setTradeSubmitting(true);
    try {
      const body = {
        symbol: values.symbol,
        action: values.action,
        quantity: String(values.quantity),
        idempotency_key: `game-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      };
      if (values.action === 'buy') await api.buyStock(body);
      else await api.sellStock(body);
      showToast(`Simulated ${values.action} of ${values.quantity} ${values.symbol} executed.`, 'success');
      refreshAll();
      form.reset({ symbol: values.symbol, action: values.action, quantity: 1 });
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setTradeSubmitting(false);
    }
  });

  const openTrade = (symbol: string, action: GameAction) => {
    form.setValue('symbol', symbol);
    form.setValue('action', action);
    setTradeAction(action);
    setSelectedSymbol(symbol);
    setTab('trade');
  };

  // ---- Reset game dialog (two-step confirmation) ----
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [resetStep2, setResetStep2] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetConfirming, setResetConfirming] = useState(false);

  const handleReset = async () => {
    setResetConfirming(true);
    try {
      await api.resetGame({ confirm: true });
      await api.acknowledgeExpensePlanChange();
      setResetDialogOpen(false);
      setResetStep2(false);
      setResetConfirmText('');
      refreshAll();
      showToast('Virtual game account reset — fresh start.', 'success');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setResetConfirming(false);
    }
  };

  // ---- Watchlist actions ----
  const [watchlistModalOpen, setWatchlistModalOpen] = useState(false);
  const [watchlistSymbol, setWatchlistSymbol] = useState('');

  const addWatchlist = async (symbol?: string) => {
    try {
      await api.addToWatchlist({ symbol: (symbol ?? watchlistSymbol).toUpperCase() });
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
  const [chatLanguage, setChatLanguage] = useState<LanguageCode>('en-IN');
  const [chatMessages, setChatMessages] = useState<
    Array<{ role: 'user' | 'assistant'; content: string; meta?: GameChatResponse }>
  >([]);
  const [chatInput, setChatInput] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [guidedMode, setGuidedMode] = useState(false);
  const [guidedNode, setGuidedNode] = useState('root');
  const [guidedReply, setGuidedReply] = useState('');
  const [guidedOptions, setGuidedOptions] = useState<GameChatTreeOption[]>([]);
  const [guidedLoading, setGuidedLoading] = useState(false);
  const [guidedTranslationError, setGuidedTranslationError] = useState<string | null>(null);
  const skipLanguageReload = useRef(true);

  const loadGuidedNode = async (nodeId: string, language = chatLanguage) => {
    setGuidedLoading(true);
    try {
      const res = await api.gameChatTree({ node_id: nodeId, target_language: language });
      setGuidedNode(res.node_id ?? nodeId);
      setGuidedReply(res.translated_reply || res.reply);
      setGuidedOptions(res.options ?? []);
      const trErr = res.translation_error;
      setGuidedTranslationError(
        trErr
          ? `Translation warning: ${typeof trErr === 'string' ? trErr : (trErr.message || trErr.code || 'Mayura unavailable')} — showing English text.`
          : null,
      );
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setGuidedLoading(false);
    }
  };

  // Switching the guided-chat language re-translates the current step and its options.
  useEffect(() => {
    if (skipLanguageReload.current) {
      skipLanguageReload.current = false;
      return;
    }
    if (guidedMode) void loadGuidedNode(guidedNode, chatLanguage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatLanguage]);

  const sendChat = async (override?: string) => {
    const text = (override ?? chatInput).trim();
    if (!text) return;
    setChatMessages((prev) => [...prev, { role: 'user', content: text }]);
    setChatInput('');
    setChatSending(true);
    try {
      const res = await api.gameChat({ message: text, language: chatLanguage });
      setChatMessages((prev) => [...prev, { role: 'assistant', content: res.assistant_message, meta: res }]);
    } catch (err) {
      setChatMessages((prev) => [...prev, { role: 'assistant', content: errorMessage(err) }]);
    } finally {
      setChatSending(false);
    }
  };

  const p = portfolioState.data;
  const acct = accountState.data;
  const quotes = quotesState.data ?? [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <KanjoosMascot size="sm" mood="celebrate" />
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-ink">Invest &amp; Learn</h1>
            <p className="mt-1 text-sm text-muted">
              Virtual stock market simulation and financial learning. All trades are simulated — no real money, no real orders.
            </p>
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          leftIcon={<RotateCcw className="h-4 w-4" />}
          onClick={() => { setResetDialogOpen(true); setResetStep2(false); setResetConfirmText(''); }}
        >
          Reset Game
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="primary">VIRTUAL / EDUCATIONAL ONLY</Badge>
        <Badge tone="neutral">DELAYED / HISTORICAL DATA</Badge>
        <Badge tone="warning">PAST PATTERNS DO NOT GUARANTEE FUTURE PRICES</Badge>
      </div>

      {/* Tab navigation */}
      <div className="flex gap-1 overflow-x-auto rounded-xl border border-[#CFE4EC] bg-white p-1.5">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition ${
              tab === id ? 'bg-primary text-white' : 'text-muted hover:bg-[#EAF5F8] hover:text-ink'
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {tab === 'dashboard' && (
        <GameDashboard
          acct={acct}
          p={p}
          quotesState={quotesState}
          marketData={marketDataState}
          setTab={setTab}
          openTrade={openTrade}
          onReset={() => { setResetDialogOpen(true); setResetStep2(false); setResetConfirmText(''); }}
        />
      )}
      {tab === 'explore' && (
        <ExploreStocks
          symbolsState={symbolsState}
          quotesState={quotesState}
          marketDataState={marketDataState}
          selectedSymbol={selectedSymbol}
          setSelectedSymbol={setSelectedSymbol}
          selectedRange={selectedRange}
          setSelectedRange={setSelectedRange}
          watchlist={watchlistState.data ?? []}
          addWatchlist={addWatchlist}
          removeWatchlist={removeWatchlist}
          openTrade={openTrade}
        />
      )}
      {tab === 'portfolio' && <PortfolioView p={p} />}
      {tab === 'watchlist' && (
        <WatchlistView
          watchlistState={watchlistState}
          quotes={quotes}
          symbolsState={symbolsState}
          addWatchlist={addWatchlist}
          removeWatchlist={removeWatchlist}
          watchlistModalOpen={watchlistModalOpen}
          setWatchlistModalOpen={setWatchlistModalOpen}
          watchlistSymbol={watchlistSymbol}
          setWatchlistSymbol={setWatchlistSymbol}
          openTrade={openTrade}
        />
      )}
      {tab === 'trade' && (
        <Card title="Simulated Buy / Sell" subtitle="Executes at the latest delayed closing price — no real money moves">
          <TradeView
            form={form}
            submitTrade={submitTrade}
            tradeSubmitting={tradeSubmitting}
            tradeAction={tradeAction}
            setTradeAction={setTradeAction}
            maxQuantity={maxQuantity}
            holding={holding}
            quote={selectedQuote}
            symbols={symbolsState.data ?? []}
            cash={cash}
            estimatedTotal={estimatedTotal}
            setTab={setTab}
          />
        </Card>
      )}
      {tab === 'history' && <TradeHistoryView tradesState={tradesState} />}
      {tab === 'learn' && (
        <LearnAlchemy
          lessonsState={lessonsState}
          marketDataState={marketDataState}
          selectedSymbol={selectedSymbol}
          setSelectedSymbol={setSelectedSymbol}
          selectedRange={selectedRange}
          setSelectedRange={setSelectedRange}
          symbols={symbolsState.data ?? []}
          onExplore={() => setTab('explore')}
        />
      )}
      {tab === 'alchemy' && <AlchemyCurriculumView />}
      {tab === 'quizzes' && <QuizzesView />}
      {tab === 'chat' && (
        <ChatView
          chatLanguage={chatLanguage}
          setChatLanguage={setChatLanguage}
          chatMessages={chatMessages}
          chatInput={chatInput}
          setChatInput={setChatInput}
          chatSending={chatSending}
          sendChat={sendChat}
          guidedMode={guidedMode}
          setGuidedMode={(enabled) => {
            setGuidedMode(enabled);
            if (enabled && !guidedReply) void loadGuidedNode('root');
          }}
          guidedNode={guidedNode}
          guidedReply={guidedReply}
          guidedOptions={guidedOptions}
          guidedLoading={guidedLoading}
          guidedTranslationError={guidedTranslationError}
          loadGuidedNode={loadGuidedNode}
        />
      )}

      {/* Expense plan change dialog */}
      <Modal open={planDialogOpen && planChanged} onClose={() => void keepExistingGame()} title="Expense plan changed" size="md">
        <p className="mb-4 leading-relaxed text-muted">{planMessage}</p>
        {!planStep2 ? (
          <>
            <p className="mb-4 text-xs text-warning">
              <AlertTriangle className="mr-2 inline h-3.5 w-3.5 shrink-0" />
              Resetting will permanently erase your virtual portfolio, holdings, and trade history. This cannot be undone.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" loading={planBusy} onClick={() => void keepExistingGame()}>
                Keep Existing Game
              </Button>
              <Button variant="danger" disabled={planBusy} onClick={() => setPlanStep2(true)}>
                Reset Game
              </Button>
            </div>
          </>
        ) : (
          <div className="space-y-3">
            <p className="rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs text-error">
              Final confirmation: this permanently erases all virtual holdings, cash balance, and trade history.
            </p>
            <p className="text-xs font-medium text-ink">Type &quot;RESET&quot; to confirm:</p>
            <Input
              value={planConfirmText}
              onChange={(e) => setPlanConfirmText(e.target.value.toUpperCase())}
              placeholder="RESET"
              className="w-36"
            />
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={planBusy} onClick={() => setPlanStep2(false)}>Back</Button>
              <Button
                variant="danger"
                loading={planBusy}
                disabled={planBusy || planConfirmText !== 'RESET'}
                onClick={() => void resetForNewPlan()}
              >
                Permanently Reset Game
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Reset game dialog */}
      <Modal open={resetDialogOpen} onClose={() => setResetDialogOpen(false)} title="Reset Virtual Game Account" size="md">
        <p className="mb-4 leading-relaxed text-muted">
          This will close all virtual positions, clear your portfolio and trade history, and start a fresh game using
          your current available unplanned amount.
        </p>
        {!resetStep2 ? (
          <>
            <p className="mb-4 text-xs text-warning">
              <AlertTriangle className="mr-2 inline h-3.5 w-3.5 shrink-0" />
              This action permanently erases your virtual portfolio and game history.
            </p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setResetDialogOpen(false)}>Cancel</Button>
              <Button variant="secondary" onClick={() => setResetStep2(true)}>I understand, continue</Button>
            </div>
          </>
        ) : (
          <div className="space-y-3">
            <p className="text-xs font-medium text-ink">Type &quot;RESET&quot; to confirm:</p>
            <Input
              value={resetConfirmText}
              onChange={(e) => setResetConfirmText(e.target.value.toUpperCase())}
              placeholder="RESET"
              className="w-36"
            />
            <div className="flex gap-2">
              <Button variant="outline" disabled={resetConfirming} onClick={() => setResetStep2(false)}>Back</Button>
              <Button
                variant="danger"
                loading={resetConfirming}
                onClick={() => void handleReset()}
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

/* ========================= Shared quote helpers ========================= */

function QuotePrice({ quote }: { quote: MarketQuote | undefined }) {
  const price = priceOf(quote);
  if (!price) return <span className="font-mono text-muted">—</span>;
  const pct = quote?.change_pct;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-mono font-semibold tabular text-ink">{formatINR(price)}</span>
      {pct != null && (
        <span className={`inline-flex items-center gap-0.5 text-[11px] font-semibold tabular ${pct >= 0 ? 'text-success' : 'text-error'}`}>
          {pct >= 0 ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
          {pct >= 0 ? '+' : ''}{pct.toFixed(2)}%
        </span>
      )}
    </div>
  );
}

function QuoteFootnote({ quote }: { quote: MarketQuote | undefined }) {
  if (!quote) return <p className="mt-1 text-[10px] text-muted">Loading delayed quote…</p>;
  return (
    <div className="mt-1.5 space-y-1">
      <p className="text-[10px] text-muted">
        {quote.as_of ? `Close ${quote.as_of}` : 'No close available'} · Delayed
        {quote.is_sample ? ' · SAMPLE DATA' : ''}
      </p>
      {quote.data_error && <p className="text-[10px] text-warning">{quote.data_error}</p>}
    </div>
  );
}

/* ========================= Game Dashboard ========================= */

function GameDashboard({
  acct,
  p,
  quotesState,
  marketData,
  setTab,
  openTrade,
  onReset,
}: {
  acct: GameAccount | null | undefined;
  p: PortfolioExtended | null | undefined;
  quotesState: AsyncState<MarketQuote[]>;
  marketData: AsyncState<MarketData>;
  setTab: (t: Tab) => void;
  openTrade: (symbol: string, action: GameAction) => void;
  onReset: () => void;
}) {
  const cash = acct?.cash ?? p?.cash ?? '0.00';
  const totalValue = p?.total_value ?? cash;
  const totalPnl = p?.total_pnl ?? '0.00';
  const pnlNum = Number(totalPnl);
  const holdingsCount = p?.holdings.length ?? 0;
  const quotes = quotesState.data ?? [];
  const quoteBySymbol = new Map(quotes.map((q) => [q.symbol, q]));
  const latestClose = marketData.data?.points?.[marketData.data.points.length - 1]?.close;

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <p className="text-xs text-muted">Virtual cash</p>
          <p className="mt-1.5 text-2xl font-bold tabular text-ink">{formatINR(cash)}</p>
          <p className="mt-1 text-[10px] text-muted">Separate from real wallet</p>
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
          <p className="mt-1 text-[10px] text-muted">
            Realized: {formatINR(p?.realized_pnl ?? '0.00')} · Unrealized: {formatINR(p?.unrealized_pnl ?? '0.00')}
          </p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Holdings</p>
          <p className="mt-1.5 text-2xl font-bold tabular text-ink">{holdingsCount}</p>
        </Card>
      </div>

      <Card title="Market overview" subtitle="Delayed daily closing prices for learning — click a symbol to trade">
        {quotesState.loading && quotes.length === 0 ? (
          <LoadingSpinner label="Loading market quotes…" />
        ) : quotesState.error && quotes.length === 0 ? (
          <ErrorState message={quotesState.error} onRetry={quotesState.reload} />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {quotes.map((q) => (
              <div
                key={q.symbol}
                className="rounded-xl border border-white/[0.06] bg-surface p-3 transition hover:border-primary/40"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-ink">{q.symbol}</p>
                  <Badge tone="neutral">{q.exchange}</Badge>
                </div>
                <p className="mt-0.5 truncate text-[11px] text-muted">{q.name}</p>
                <div className="mt-1.5">
                  <QuotePrice quote={q} />
                </div>
                <QuoteFootnote quote={q} />
                <div className="mt-2 flex gap-2">
                  <Button variant="ghost" size="sm" onClick={() => openTrade(q.symbol, 'buy')}>Buy</Button>
                  <Button variant="ghost" size="sm" onClick={() => setTab('explore')}>Chart</Button>
                </div>
              </div>
            ))}
          </div>
        )}
        {marketData.error && <p className="mt-3 text-[11px] text-error">{marketData.error}</p>}
        {latestClose != null && (
          <p className="mt-3 text-[11px] text-muted">
            Latest {marketData.data?.symbol} close: {formatINR(String(latestClose))} ({marketData.data?.points?.slice(-1)[0]?.date})
          </p>
        )}
      </Card>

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
                {(p?.holdings ?? []).map((h) => {
                  const hPnl = Number(h.unrealized_pnl);
                  return (
                    <tr key={h.symbol}>
                      <td className="py-3 pr-3 font-semibold text-ink">
                        {h.symbol}
                        {h.price_is_sample && <span className="ml-1 text-[10px] text-warning">SAMPLE</span>}
                      </td>
                      <td className="py-3 pr-3 text-right">{h.quantity}</td>
                      <td className="py-3 pr-3 text-right">{formatINR(h.avg_price)}</td>
                      <td className="py-3 pr-3 text-right">{formatINR(h.current_price)}</td>
                      <td className="py-3 text-right font-semibold text-ink">{formatINR(h.current_value)}</td>
                      <td className={`py-3 text-right font-semibold ${hPnl >= 0 ? 'text-success' : 'text-error'}`}>
                        {hPnl >= 0 ? '+' : ''}{formatINR(h.unrealized_pnl)} ({h.unrealized_pnl_pct.toFixed(1)}%)
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {quoteBySymbol.size === 0 && <p className="mt-2 text-[11px] text-muted">Waiting for delayed price updates…</p>}
          </div>
        )}
      </Card>

      <Card title="Quick actions" subtitle="Start trading or learning">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Button fullWidth variant="primary" leftIcon={<Plus className="h-4 w-4" />} onClick={() => openTrade('RELIANCE', 'buy')}>
            Buy Stock
          </Button>
          <Button fullWidth variant="outline" leftIcon={<TrendingDown className="h-4 w-4" />} onClick={() => setTab('trade')}>
            Sell Stock
          </Button>
          <Button fullWidth variant="secondary" leftIcon={<Play className="h-4 w-4" />} onClick={() => setTab('learn')}>
            Learn Alchemy
          </Button>
          <Button fullWidth variant="ghost" leftIcon={<RotateCcw className="h-4 w-4" />} onClick={onReset}>
            Reset Game
          </Button>
        </div>
      </Card>
    </div>
  );
}

/* ========================= Explore Stocks ========================= */

function ExploreStocks({
  symbolsState,
  quotesState,
  marketDataState,
  selectedSymbol,
  setSelectedSymbol,
  selectedRange,
  setSelectedRange,
  watchlist,
  addWatchlist,
  removeWatchlist,
  openTrade,
}: {
  symbolsState: AsyncState<MarketSearchResult[]>;
  quotesState: AsyncState<MarketQuote[]>;
  marketDataState: AsyncState<MarketData>;
  selectedSymbol: string;
  setSelectedSymbol: (s: string) => void;
  selectedRange: RangeKey;
  setSelectedRange: (r: RangeKey) => void;
  watchlist: WatchlistItem[];
  addWatchlist: (symbol?: string) => void;
  removeWatchlist: (symbol: string) => void;
  openTrade: (symbol: string, action: GameAction) => void;
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const symbols = symbolsState.data ?? [];
  const quotes = quotesState.data ?? [];
  const quoteBySymbol = new Map(quotes.map((q) => [q.symbol, q]));
  const filtered = symbols.filter(
    (s) =>
      s.symbol.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.name.toLowerCase().includes(searchQuery.toLowerCase()),
  );
  const selectedQuote = quoteBySymbol.get(selectedSymbol);
  const points = marketDataState.data?.points ?? [];
  const isWatched = watchlist.some((w) => w.symbol === selectedSymbol);

  return (
    <div className="space-y-5">
      <Card title="Explore NSE / BSE stocks" subtitle="Delayed or historical prices — never real-time, never fabricated">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            placeholder="Search stocks (e.g. RELIANCE, TCS)"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            leftAdornment={<Search className="h-4 w-4 shrink-0" />}
            className="flex-1 max-w-md"
          />
          {quotesState.loading && <LoadingSpinner label="Fetching prices…" className="py-0" />}
        </div>

        {symbolsState.error && <ErrorState message={symbolsState.error} onRetry={symbolsState.reload} />}
        {!symbolsState.loading && !symbolsState.error && filtered.length === 0 ? (
          <EmptyState title="No stocks found" description="Try a different search term." />
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((s) => {
              const isSelected = s.symbol === selectedSymbol;
              const q = quoteBySymbol.get(s.symbol);
              return (
                <button
                  key={s.symbol}
                  type="button"
                  onClick={() => setSelectedSymbol(s.symbol)}
                  className={`flex flex-col gap-1.5 rounded-xl border p-3 text-left transition ${
                    isSelected ? 'border-primary bg-primary/10' : 'border-white/[0.06] hover:border-primary/40 hover:bg-white/[0.04]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-ink">{s.symbol}</span>
                    <Badge tone="neutral">{s.exchange}</Badge>
                  </div>
                  <p className="truncate text-xs text-muted">{s.name}</p>
                  <QuotePrice quote={q} />
                  <QuoteFootnote quote={q} />
                </button>
              );
            })}
          </div>
        )}
      </Card>

      <Card
        title={`${selectedSymbol} — price history`}
        subtitle={marketDataState.data?.data_source ?? 'Delayed/historical educational data'}
        icon={<BarChart3 className="h-5 w-5" />}
        action={
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => (isWatched ? removeWatchlist(selectedSymbol) : void addWatchlist(selectedSymbol))}
              disabled={!isWatched && Boolean(watchlist.find((w) => w.symbol === selectedSymbol))}
            >
              <Star className={`h-3.5 w-3.5 ${isWatched ? 'fill-warning text-warning' : ''}`} />
              {isWatched ? 'Watching' : 'Watch'}
            </Button>
          </div>
        }
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs text-muted">Latest delayed close</p>
            <QuotePrice quote={selectedQuote} />
            <QuoteFootnote quote={selectedQuote} />
          </div>
          <div className="flex flex-wrap gap-1">
            {RANGES.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setSelectedRange(r)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                  selectedRange === r ? 'bg-primary text-background' : 'bg-white/[0.06] text-muted hover:text-ink'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>

        {marketDataState.loading ? (
          <LoadingSpinner label="Loading historical chart…" />
        ) : marketDataState.error ? (
          <ErrorState message={marketDataState.error} onRetry={marketDataState.reload} />
        ) : points.length === 0 ? (
          <EmptyState title="No chart points available" />
        ) : (
          <SimpleLineChart
            data={points.map((pt) => ({ date: pt.date, value: Number(pt.close) }))}
            label="Delayed close"
            money
            height={260}
          />
        )}

        {marketDataState.data && (
          <div className="mt-4 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-xs leading-relaxed text-warning">
            <strong>Educational data notice:</strong> {marketDataState.data.explanation} Past patterns do not guarantee future prices.
          </div>
        )}

        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => openTrade(selectedSymbol, 'buy')}>
            Simulated Buy {selectedSymbol}
          </Button>
          <Button variant="outline" onClick={() => openTrade(selectedSymbol, 'sell')}>
            Simulated Sell {selectedSymbol}
          </Button>
        </div>
      </Card>
    </div>
  );
}

/* ========================= Portfolio View ========================= */

function PortfolioView({ p }: { p: PortfolioExtended | null | undefined }) {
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
          <p className="mt-1 text-[10px] text-muted">
            Realized: {formatINR(p.realized_pnl)} · Unrealized: {formatINR(p.unrealized_pnl)}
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
                {p.holdings.map((h) => {
                  const hPnl = Number(h.unrealized_pnl);
                  return (
                    <tr key={h.symbol}>
                      <td className="py-3 pr-3 font-semibold text-ink">
                        {h.symbol}
                        {h.price_is_sample && <span className="ml-1 text-[10px] text-warning">SAMPLE</span>}
                      </td>
                      <td className="py-3 pr-3 text-right">{h.quantity}</td>
                      <td className="py-3 pr-3 text-right">{formatINR(h.avg_price)}</td>
                      <td className="py-3 pr-3 text-right">{formatINR(h.current_price)}</td>
                      <td className="py-3 text-right font-semibold text-ink">{formatINR(h.current_value)}</td>
                      <td className={`py-3 text-right font-semibold ${hPnl >= 0 ? 'text-success' : 'text-error'}`}>
                        {hPnl >= 0 ? '+' : ''}{formatINR(h.unrealized_pnl)} ({h.unrealized_pnl_pct.toFixed(1)}%)
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="mt-3 text-[11px] text-muted">
              {p.holdings.find((h) => h.price_date)?.price_date
                ? `Prices as of ${p.holdings.find((h) => h.price_date)?.price_date} (delayed daily close). `
                : ''}
              Unrealized P&amp;L uses the latest delayed close; realized P&amp;L is locked in at each simulated sell.
            </p>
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
                  <th className="py-2.5 pr-3 text-right">Total</th>
                  <th className="py-2.5 pr-3 text-right">Realized P&amp;L</th>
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
                    <td className="py-3 pr-3 text-right font-semibold text-ink">{formatINR(t.total)}</td>
                    <td className="py-3 pr-3 text-right">
                      {t.action === 'sell' ? formatINR(t.realized_pnl ?? '0.00') : '—'}
                    </td>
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
  quotes,
  symbolsState,
  addWatchlist,
  removeWatchlist,
  watchlistModalOpen,
  setWatchlistModalOpen,
  watchlistSymbol,
  setWatchlistSymbol,
  openTrade,
}: {
  watchlistState: AsyncState<WatchlistItem[]>;
  quotes: MarketQuote[];
  symbolsState: AsyncState<MarketSearchResult[]>;
  addWatchlist: (symbol?: string) => void;
  removeWatchlist: (symbol: string) => void;
  watchlistModalOpen: boolean;
  setWatchlistModalOpen: (v: boolean) => void;
  watchlistSymbol: string;
  setWatchlistSymbol: (v: string) => void;
  openTrade: (symbol: string, action: GameAction) => void;
}) {
  const watchlist = watchlistState.data ?? [];
  const allSymbols = symbolsState.data ?? [];
  const quoteBySymbol = new Map(quotes.map((q) => [q.symbol, q]));

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => setWatchlistModalOpen(true)} leftIcon={<Plus className="h-4 w-4" />}>
          Add to watchlist
        </Button>
      </div>

      {watchlistState.error && <ErrorState message={watchlistState.error} onRetry={watchlistState.reload} />}
      {watchlist.length === 0 ? (
        <EmptyState title="Watchlist is empty" description="Add stocks you want to follow." />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {watchlist.map((item) => {
            const symbolInfo = allSymbols.find((s) => s.symbol === item.symbol);
            const quote = quoteBySymbol.get(item.symbol);
            return (
              <Card key={item.symbol} className="p-3">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-semibold text-ink">{item.symbol}</span>
                  <button
                    type="button"
                    onClick={() => removeWatchlist(item.symbol)}
                    className="rounded-lg p-1 text-muted hover:text-error hover:bg-error/10"
                    aria-label={`Remove ${item.symbol}`}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                {symbolInfo && <p className="text-xs text-muted">{symbolInfo.name}</p>}
                <QuotePrice quote={quote} />
                <QuoteFootnote quote={quote} />
                <Button variant="ghost" size="sm" className="mt-2" onClick={() => openTrade(item.symbol, 'buy')}>
                  Simulate Buy
                </Button>
              </Card>
            );
          })}
        </div>
      )}

      <Modal open={watchlistModalOpen} onClose={() => setWatchlistModalOpen(false)} title="Add to watchlist" size="sm">
        <Select
          label="Symbol"
          value={watchlistSymbol}
          onChange={(e) => setWatchlistSymbol(e.target.value)}
          options={[
            { value: '', label: 'Choose a stock…' },
            ...allSymbols
              .filter((s) => !watchlist.some((w) => w.symbol === s.symbol))
              .map((s) => ({ value: s.symbol, label: `${s.symbol} — ${s.name}` })),
          ]}
        />
        <div className="mt-4 flex gap-2">
          <Button variant="outline" onClick={() => setWatchlistModalOpen(false)}>Cancel</Button>
          <Button variant="primary" disabled={!watchlistSymbol} onClick={() => void addWatchlist()}>Add</Button>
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
  quote,
  symbols,
  cash,
  estimatedTotal,
  setTab,
}: {
  form: ReturnType<typeof useForm<z.infer<typeof tradeSchema>>>;
  submitTrade: (e: FormEvent) => void;
  tradeSubmitting: boolean;
  tradeAction: GameAction;
  setTradeAction: (v: GameAction) => void;
  maxQuantity: number;
  holding: { quantity: string; current_price: string } | undefined;
  quote: MarketQuote | undefined;
  symbols: MarketSearchResult[];
  cash: number;
  estimatedTotal: number;
  setTab: (t: Tab) => void;
}) {
  const quantityNum = Number(form.watch('quantity')) || 0;
  const cashAfter = tradeAction === 'buy' ? cash - estimatedTotal : cash + estimatedTotal;
  const insufficientBuy = tradeAction === 'buy' && estimatedTotal > cash;
  const insufficientSell = tradeAction === 'sell' && (holding == null || quantityNum > maxQuantity);

  return (
    <form onSubmit={submitTrade} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Select
          label="Symbol"
          options={(symbols.length ? symbols : [{ symbol: 'RELIANCE', name: 'Reliance Industries', exchange: 'NSE', currency: 'INR' }])
            .map((s) => ({ value: s.symbol, label: `${s.symbol} — ${s.name}` }))}
          value={form.watch('symbol')}
          onChange={(e) => form.setValue('symbol', e.target.value)}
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
            const next = e.target.value as GameAction;
            setTradeAction(next);
            form.setValue('action', next);
          }}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          type="number"
          min={1}
          max={maxQuantity === Infinity ? undefined : maxQuantity}
          label="Quantity (whole shares)"
          error={form.formState.errors.quantity?.message}
          {...form.register('quantity')}
        />
        <Input
          type="number"
          step="0.01"
          min="0.01"
          label="Exec. price (₹, delayed)"
          value={quote?.price != null ? String(quote.price) : ''}
          readOnly
          className="bg-surface/50"
        />
      </div>
      <QuoteFootnote quote={quote} />

      <div className="rounded-xl border border-white/[0.06] bg-surface/60 p-3">
        <div className="flex justify-between text-sm">
          <span className="text-muted">Available virtual cash</span>
          <span className="font-semibold text-ink">{formatINR(String(cash))}</span>
        </div>
        <div className="mt-1 flex justify-between text-sm">
          <span className="text-muted">Estimated total</span>
          <span className="font-semibold text-ink">{formatINR(String(estimatedTotal))}</span>
        </div>
        <div className="mt-1 flex justify-between text-sm">
          <span className="text-muted">Virtual cash after trade</span>
          <span className={`font-semibold ${cashAfter < 0 ? 'text-error' : 'text-success'}`}>
            {formatINR(String(Math.max(0, cashAfter)))}
          </span>
        </div>
        {tradeAction === 'sell' && holding && (
          <p className="mt-2 text-[11px] text-muted">
            You hold {holding.quantity} shares of {form.watch('symbol')}.
          </p>
        )}
        {insufficientBuy && <p className="mt-2 text-[11px] text-error">Insufficient virtual cash for this purchase.</p>}
        {insufficientSell && <p className="mt-2 text-[11px] text-error">Not enough virtual shares to sell.</p>}
        {quote?.is_sample && (
          <p className="mt-2 text-[11px] text-warning">
            SAMPLE educational price — live market data was unavailable.
          </p>
        )}
      </div>

      <p className="text-[11px] leading-relaxed text-muted">
        Simulated trades use delayed market data and do not replicate actual exchange execution. No real money moves. Past patterns do not guarantee future prices.
      </p>

      <div className="flex gap-2">
        <Button type="button" variant="outline" onClick={() => setTab('portfolio')}>Cancel</Button>
        <Button
          type="submit"
          variant="primary"
          loading={tradeSubmitting}
          disabled={tradeSubmitting || quantityNum <= 0 || insufficientBuy || insufficientSell || !quote?.price}
        >
          Confirm {tradeAction === 'buy' ? 'Buy' : 'Sell'}
        </Button>
      </div>
    </form>
  );
}

/* ========================= Trade History View ========================= */

function TradeHistoryView({ tradesState }: { tradesState: AsyncState<GameTrade[]> }) {
  if (tradesState.loading && !tradesState.data) return <LoadingSpinner />;
  const trades = tradesState.data ?? [];

  return (
    <div className="space-y-5">
      <Card title="Trade history" subtitle="All simulated buy/sell orders (audit log)">
        {tradesState.error && <ErrorState message={tradesState.error} onRetry={tradesState.reload} />}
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
                  <th className="py-2.5 pr-3 text-right">Total</th>
                  <th className="py-2.5 pr-3 text-right">Realized P&amp;L</th>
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
                    <td className="py-3 pr-3 text-right font-semibold text-ink">{formatINR(t.total)}</td>
                    <td className="py-3 pr-3 text-right">
                      {t.action === 'sell' ? formatINR(t.realized_pnl ?? '0.00') : '—'}
                    </td>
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

function LearnAlchemy({
  lessonsState,
  marketDataState,
  selectedSymbol,
  setSelectedSymbol,
  selectedRange,
  setSelectedRange,
  symbols,
  onExplore,
}: {
  lessonsState: AsyncState<{ lessons: Lesson[] }>;
  marketDataState: AsyncState<MarketData>;
  selectedSymbol: string;
  setSelectedSymbol: (symbol: string) => void;
  selectedRange: RangeKey;
  setSelectedRange: (range: RangeKey) => void;
  symbols: MarketSearchResult[];
  onExplore: () => void;
}) {
  const lessons = lessonsState.data?.lessons ?? [];
  const [selected, setSelected] = useState<number | string | null>(lessons[0]?.id ?? null);
  const active = lessons.find((l) => l.id === selected) ?? lessons[0];

  const stockList: Array<{ symbol: string; name: string }> = symbols.length > 0 ? symbols : FALLBACK_STOCKS;
  const symbolOptions = stockList.map((s) => ({
    value: s.symbol,
    label: `${s.symbol} — ${s.name}`,
  }));
  if (!symbolOptions.some((o) => o.value === selectedSymbol)) {
    symbolOptions.unshift({ value: selectedSymbol, label: selectedSymbol });
  }

  const marketPoints = normalizeTrendPoints(marketDataState.data?.points);
  const marketTrend = marketPoints.length >= 2 ? trendDirection(marketPoints.map((p) => p.value)) : null;
  const SignIcon = marketTrend?.tone === 'success' ? TrendingUp : marketTrend?.tone === 'error' ? TrendingDown : Minus;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/35 bg-warning/10 px-4 py-3 text-xs text-warning">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        <span>
          <strong>Past patterns do not predict future prices.</strong> These examples are for education only, not investment advice.
        </span>
      </div>

      {lessonsState.loading && !lessonsState.data ? (
        <LoadingSpinner />
      ) : lessonsState.error ? (
        <ErrorState message={lessonsState.error} onRetry={lessonsState.reload} />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[300px_1fr]">
          <Card title={`Lessons (${lessons.length})`} padded={false}>
            <ul className="divide-y divide-[#CFE4EC]">
              {lessons.map((lesson, i) => (
                <li key={lesson.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(lesson.id)}
                    className={`w-full px-5 py-3.5 text-left transition ${
                      active?.id === lesson.id ? 'bg-primary/10 text-primary-soft' : 'text-muted hover:bg-[#EAF5F8] hover:text-ink'
                    }`}
                  >
                    <span className="text-[10px] font-semibold uppercase tracking-wider opacity-70">Topic {i + 1}</span>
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
              {normalizeTrendPoints(active.chart_points).length >= 2 && (
                <div className="mt-5 rounded-xl border border-[#CFE4EC] bg-surface/50 p-3">
                  <LessonTrendChart points={active.chart_points} label="Illustrative close" height={220} />
                </div>
              )}
              <div className="mt-4 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-xs leading-relaxed text-warning">
                <strong>Caution:</strong> {active.caution || 'Past patterns do not predict future prices.'}
              </div>
            </Card>
          )}
        </div>
      )}

      <Card
        title="Stock trend practice — delayed NSE charts"
        subtitle="See how these trend concepts appear in real historical stock and index charts"
        icon={<TrendingUp className="h-5 w-5" />}
      >
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[190px] flex-1">
            <Select
              label="Stock / index"
              value={selectedSymbol}
              onChange={(e) => setSelectedSymbol(e.target.value)}
              options={symbolOptions}
            />
          </div>
          <div className="min-w-[130px]">
            <Select
              label="Period"
              value={selectedRange}
              onChange={(e) => setSelectedRange(e.target.value as RangeKey)}
              options={RANGES.map((r) => ({ value: r, label: RANGE_LABELS[r] }))}
            />
          </div>
          <Badge tone="primary">DELAYED / HISTORICAL</Badge>
          {marketTrend && (
            <Badge tone={marketTrend.tone}>
              <SignIcon className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
              {marketTrend.label} ({marketTrend.changePct > 0 ? '+' : ''}{marketTrend.changePct.toFixed(1)}%)
            </Badge>
          )}
          <Button variant="outline" size="sm" onClick={onExplore}>
            Open in Explore Stocks
          </Button>
        </div>

        {marketDataState.loading && !marketDataState.data ? (
          <LoadingSpinner label="Loading historical stock trend…" />
        ) : marketDataState.error ? (
          <ErrorState message={marketDataState.error} onRetry={marketDataState.reload} />
        ) : marketDataState.data ? (
          <div className="mt-4 space-y-3">
            {marketPoints.length >= 2 ? (
              <div className="rounded-xl border border-[#CFE4EC] bg-surface/50 p-3">
                <SimpleLineChart
                  data={marketPoints}
                  label={`${selectedSymbol} close (₹)`}
                  height={260}
                  money
                  color={marketTrend?.color ?? '#0891B2'}
                  referenceLine={marketPoints[0].value}
                />
              </div>
            ) : (
              <EmptyState title="No price history for this selection" />
            )}
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <strong className="text-ink">{marketDataState.data.name}</strong>
              <span>· Source: {marketDataState.data.data_source}</span>
              {marketDataState.data.is_sample && <Badge tone="warning">SAMPLE EDUCATIONAL DATA — not real prices</Badge>}
            </div>
            <p className="text-[11px] leading-relaxed text-muted">
              {marketDataState.data.explanation} Past trends do not guarantee future prices.
            </p>
          </div>
        ) : null}
      </Card>
    </div>
  );
}

/* ========================= Alchemy Curriculum (ported) ========================= */

function AlchemyCurriculumView() {
  const state = useAsync<AlchemyResponse>(() => api.getAlchemyCurriculum(), []);
  const { showToast } = useToast();
  const [selectedLessonId, setSelectedLessonId] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [result, setResult] = useState<AlchemyQuizResult | null>(null);
  const [busy, setBusy] = useState(false);

  const levels = state.data?.levels ?? [];
  const allLessons = levels.flatMap((lvl) => lvl.lessons);
  const activeLevel = levels.find((lvl) => lvl.lessons.some((l) => l.id === selectedLessonId))
    ?? levels.find((lvl) => lvl.unlocked)
    ?? levels[0];
  const activeLesson = activeLevel?.lessons.find((l) => l.id === selectedLessonId)
    ?? activeLevel?.lessons[0]
    ?? allLessons[0];
  const completedCount = allLessons.filter((l) => l.completed).length;

  const chooseLesson = (id: string) => {
    setSelectedLessonId(id);
    setSelectedIndex(null);
    setResult(null);
  };

  const submit = async () => {
    if (!activeLesson || selectedIndex === null) return;
    setBusy(true);
    try {
      const res = await api.submitAlchemyQuiz(activeLesson.id, selectedIndex);
      setResult(res);
      state.reload();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (state.loading && !state.data) return <LoadingSpinner />;
  if (state.error && !state.data) return <ErrorState message={state.error} onRetry={state.reload} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/35 bg-warning/10 px-4 py-3 text-xs text-warning">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        <span>{state.data?.caution ?? 'Learn Alchemy is for financial education only. Past patterns never guarantee future prices.'}</span>
      </div>

      <Card title="Structured Learning Path" subtitle="Unlock each level by completing its lesson quiz" icon={<BookOpen className="h-5 w-5" />}>
        <ProgressBar
          value={allLessons.length ? (completedCount / allLessons.length) * 100 : 0}
          label={`${completedCount} of ${allLessons.length} lessons completed`}
        />
        <div className="mt-4 space-y-3">
          {levels.map((lvl) => (
            <div key={lvl.level} className="rounded-xl border border-white/[0.06] bg-surface/40 p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-ink">Level {lvl.level}: {lvl.title}</span>
                  {!lvl.unlocked && <Lock className="h-3.5 w-3.5 text-muted" />}
                </div>
                <Badge tone={lvl.completed ? 'success' : lvl.unlocked ? 'primary' : 'neutral'}>
                  {lvl.completed ? 'Completed' : lvl.unlocked ? 'Unlocked' : 'Locked'}
                </Badge>
              </div>
              <p className="mt-1 text-[11px] text-muted">{lvl.description}</p>
              {lvl.unlocked && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {lvl.lessons.map((lesson) => (
                    <button
                      key={lesson.id}
                      type="button"
                      onClick={() => chooseLesson(lesson.id)}
                      className={`rounded-lg border px-3 py-1.5 text-left text-xs transition ${
                        activeLesson?.id === lesson.id
                          ? 'border-primary bg-primary/15 text-ink'
                          : 'border-white/10 bg-surface/60 text-muted hover:border-primary/40 hover:text-ink'
                      }`}
                    >
                      {lesson.title}
                      {lesson.completed && <CheckCircle2 className="ml-1.5 inline h-3 w-3 text-success" />}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </Card>

      {activeLesson && activeLevel?.unlocked && (
        <Card title={activeLesson.title} subtitle={activeLesson.concept} icon={<GraduationCap className="h-5 w-5" />}>
          <p className="text-sm leading-relaxed text-ink">{activeLesson.summary}</p>
          {activeLesson.example && (
            <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-muted">{activeLesson.example}</p>
          )}
          {activeLesson.takeaways && activeLesson.takeaways.length > 0 && (
            <ul className="mt-3 list-disc space-y-1 pl-5 text-xs leading-relaxed text-muted">
              {activeLesson.takeaways.map((point) => <li key={point}>{point}</li>)}
            </ul>
          )}
          {normalizeTrendPoints(activeLesson.chart_points).length >= 2 && (
            <div className="mt-4 rounded-xl border border-[#CFE4EC] bg-surface/50 p-3">
              <LessonTrendChart points={activeLesson.chart_points} label="Illustrative close" height={210} />
            </div>
          )}
          {activeLesson.caution && (
            <div className="mt-3 rounded-xl border border-warning/30 bg-warning/10 px-4 py-2.5 text-xs text-warning">
              {activeLesson.caution}
            </div>
          )}

          <div className="mt-5 border-t border-white/[0.06] pt-4">
            <p className="text-xs font-semibold text-muted">Check your understanding</p>
            <p className="mt-2 text-sm font-medium text-ink">{activeLesson.quiz.question}</p>
            <div className="mt-3 space-y-2">
              {activeLesson.quiz.options.map((option, i) => {
                const chosen = selectedIndex === i;
                const revealed = result !== null;
                return (
                  <button
                    key={i}
                    type="button"
                    disabled={revealed}
                    onClick={() => setSelectedIndex(i)}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-left text-xs transition ${
                      revealed && i === result.correct_index
                        ? 'border-success/60 bg-success/15 text-ink'
                        : revealed && chosen
                          ? 'border-error/60 bg-error/15 text-ink'
                          : chosen
                            ? 'border-primary bg-primary/15 text-ink'
                            : 'border-white/10 bg-surface/60 text-muted hover:border-primary/40 hover:text-ink'
                    }`}
                  >
                    <span>{option}</span>
                    {revealed && i === result.correct_index && <CheckCircle2 className="h-4 w-4 text-success" />}
                    {revealed && chosen && !result.correct && <XCircle className="h-4 w-4 text-error" />}
                  </button>
                );
              })}
            </div>
            {result && (
              <div className={`mt-3 rounded-xl border p-3 text-xs leading-relaxed ${result.correct ? 'border-success/40 bg-success/10 text-ink' : 'border-warning/40 bg-warning/10 text-ink'}`}>
                <p className="font-semibold">{result.correct ? 'Correct!' : 'Not quite.'}</p>
                <p className="mt-1 text-muted">{result.explanation}</p>
              </div>
            )}
            <div className="mt-4 flex justify-end">
              {result ? (
                <Button onClick={() => { setResult(null); setSelectedIndex(null); }}>Try again</Button>
              ) : (
                <Button disabled={selectedIndex === null} loading={busy} onClick={() => void submit()}>
                  Submit answer
                </Button>
              )}
            </div>
          </div>
        </Card>
      )}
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
  chatLanguage,
  setChatLanguage,
  chatMessages,
  chatInput,
  setChatInput,
  chatSending,
  sendChat,
  guidedMode,
  setGuidedMode,
  guidedNode,
  guidedReply,
  guidedOptions,
  guidedLoading,
  guidedTranslationError,
  loadGuidedNode,
}: {
  chatLanguage: LanguageCode;
  setChatLanguage: (v: LanguageCode) => void;
  chatMessages: Array<{ role: 'user' | 'assistant'; content: string; meta?: GameChatResponse }>;
  chatInput: string;
  setChatInput: (v: string) => void;
  chatSending: boolean;
  sendChat: (override?: string) => void;
  guidedMode: boolean;
  setGuidedMode: (v: boolean) => void;
  guidedNode: string;
  guidedReply: string;
  guidedOptions: GameChatTreeOption[];
  guidedLoading: boolean;
  guidedTranslationError: string | null;
  loadGuidedNode: (nodeId: string) => void;
}) {
  if (guidedMode) {
    return (
      <Card
        title="Guided Learning Path (Decision Tree)"
        subtitle="Step-by-step concepts with Mayura translation — educational only, never executes trades"
        icon={<GraduationCap className="h-5 w-5" />}
        action={
          <div className="flex items-center gap-2">
            <Select
              value={chatLanguage}
              onChange={(e) => setChatLanguage(e.target.value as LanguageCode)}
              options={LANGUAGES.map((l) => ({ value: l.code, label: l.label }))}
              className="w-36"
            />
            <Button size="sm" variant="ghost" onClick={() => setGuidedMode(false)}>Free-form chat</Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="primary">Node: {guidedNode}</Badge>
            <Button size="sm" variant="outline" disabled={guidedNode === 'root'} onClick={() => loadGuidedNode('root')}>
              Start over
            </Button>
          </div>
          {guidedLoading ? (
            <LoadingSpinner label="Loading guided step…" />
          ) : (
            <div className="rounded-xl border border-white/[0.06] bg-surface/50 p-4">
              <p className="text-sm leading-relaxed text-ink">{guidedReply || 'Choose a topic below to begin.'}</p>
              {guidedTranslationError && (
                <p role="status" className="mt-2 text-xs text-warning">{guidedTranslationError}</p>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {(guidedOptions.length ? guidedOptions : [{ id: 'root', label: 'Start guided path' }]).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={guidedLoading}
                onClick={() => loadGuidedNode(opt.id)}
                className="rounded-full border border-white/10 bg-surface/60 px-3 py-1.5 text-xs text-muted transition hover:border-primary/40 hover:text-ink"
              >
                {opt.label}
              </button>
            ))}
          </div>
          <Button size="sm" variant="ghost" onClick={() => loadGuidedNode('root')}>
            Reload guided path
          </Button>
          <p className="text-[11px] text-muted">
            Past patterns do not predict future prices. This guide is for financial education only.
          </p>
        </div>
      </Card>
    );
  }

  return (
    <Card
      title="AI Learning Assistant (Mayura + Sarvam Prism)"
      subtitle="Educational only — never executes trades, never predicts prices, never uses real wallet funds"
      icon={<Bot className="h-5 w-5" />}
      action={
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => setGuidedMode(true)}>Guided path</Button>
          <Select
            value={chatLanguage}
            onChange={(e) => setChatLanguage(e.target.value as LanguageCode)}
            options={LANGUAGES.map((l) => ({ value: l.code, label: l.label }))}
            className="w-36"
          />
        </div>
      }
    >
      <div className="flex flex-col">
        <div className="mb-4 flex flex-wrap gap-2">
          {CHAT_SUGGESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={chatSending}
              onClick={() => void sendChat(q)}
              className="rounded-full border border-white/10 bg-surface/60 px-3 py-1.5 text-[11px] text-muted transition hover:border-primary/40 hover:text-ink"
            >
              {q}
            </button>
          ))}
        </div>

        <div className="flex min-h-[380px] max-h-[520px] flex-col gap-4 overflow-y-auto rounded-xl border border-white/[0.06] bg-surface/40 p-4">
          {chatMessages.length === 0 ? (
            <div className="m-auto max-w-md text-center text-muted">
              <Bot className="mx-auto mb-3 h-8 w-8 text-primary" />
              <p className="text-sm">Ask me about stocks, portfolios, delayed data, or any financial concept.</p>
              <p className="mt-2 text-[11px]">I&apos;m an educational assistant — not a financial advisor. Past patterns do not guarantee future prices.</p>
            </div>
          ) : (
            chatMessages.map((m, i) => (
              <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] rounded-xl p-3 ${
                  m.role === 'user' ? 'bg-primary text-background' : 'bg-surface text-ink border border-white/[0.06]'
                }`}>
                  <p className="text-sm leading-relaxed">{m.content}</p>
                  {m.meta && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <Badge tone="info">{m.meta.generation_source}</Badge>
                      {m.meta.intent && <Badge tone="neutral">{m.meta.intent}</Badge>}
                      {Boolean(m.meta.translation?.applied) && <Badge tone="primary">Mayura translated</Badge>}
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
          {chatSending && <LoadingSpinner label="Sarvam AI is thinking…" className="py-2" />}
        </div>

        <div className="mt-4 flex gap-2">
          <Input
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !chatSending) void sendChat(); }}
            placeholder="Ask about stocks, candlesticks, portfolios..."
            className="flex-1"
          />
          <Button
            variant="primary"
            loading={chatSending}
            leftIcon={<Send className="h-4 w-4" />}
            onClick={() => void sendChat()}
            disabled={!chatInput.trim() || chatSending}
          >
            Send
          </Button>
        </div>
      </div>
    </Card>
  );
}
