import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Coins,
  Gamepad2,
  GraduationCap,
  RotateCcw,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import { api } from '../services/api';
import { useToast } from '../contexts/ToastContext';
import { useAsync } from '../hooks/useAsync';
import type {
  Difficulty,
  GameSession,
  Lesson,
  MarketData,
  Portfolio,
  Quiz,
  QuizAttemptResponse,
  ScenarioDecision,
  ScenarioFeedback,
} from '../types';
import { MARKET_SYMBOLS } from '../utils/constants';
import { errorMessage, formatDate, formatDateTime, formatINR, percent } from '../utils/money';
import { Badge, EmptyState, ErrorState, LoadingSpinner } from '../components/Feedback';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Input, Select } from '../components/FormFields';
import { OHLCChart, SimpleLineChart } from '../components/Charts';
import { ProgressBar } from '../components/ProgressBar';

type Tab = 'market' | 'portfolio' | 'game' | 'lessons' | 'quizzes';

const TABS: Array<{ id: Tab; label: string; icon: typeof BarChart3 }> = [
  { id: 'market', label: 'Market Overview', icon: BarChart3 },
  { id: 'portfolio', label: 'Virtual Portfolio', icon: Coins },
  { id: 'game', label: 'Monthly Money Game', icon: Gamepad2 },
  { id: 'lessons', label: 'Stock Pattern Lessons', icon: BookOpen },
  { id: 'quizzes', label: 'Quizzes', icon: GraduationCap },
];

const tradeSchema = z.object({
  symbol: z.string().min(1, 'Choose a symbol'),
  action: z.enum(['buy', 'sell']),
  quantity: z.coerce.number().int().positive('Quantity must be a positive whole number'),
  price: z.coerce.number().positive('Enter a historical price'),
});

type TradeValues = z.infer<typeof tradeSchema>;

export function InvestLearnPage() {
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab') as Tab | null;
  const tab: Tab = TABS.some((t) => t.id === tabParam) ? tabParam! : 'market';
  const setTab = (next: Tab) => setParams({ tab: next });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Invest & Learn</h1>
        <p className="mt-1 text-sm text-muted">
          A safe educational sandbox: virtual money, delayed / historical charts, habits practice and quizzes.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="primary">VIRTUAL / EDUCATIONAL ONLY</Badge>
        <Badge tone="neutral">DELAYED / HISTORICAL DATA</Badge>
      </div>

      <div className="flex gap-1.5 overflow-x-auto rounded-xl border border-white/[0.06] bg-surface/70 p-1.5">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === id ? 'bg-primary text-background' : 'text-muted hover:bg-white/[0.06] hover:text-ink'
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {tab === 'market' && <MarketOverview />}
      {tab === 'portfolio' && <VirtualPortfolio />}
      {tab === 'game' && <MoneyGame />}
      {tab === 'lessons' && <PatternLessons />}
      {tab === 'quizzes' && <Quizzes />}
    </div>
  );
}

/* ---------------- (a) Market Overview ---------------- */

function MarketOverview() {
  const [symbol, setSymbol] = useState('RELIANCE');
  const [range, setRange] = useState('1y');
  const state = useAsync<MarketData>(() => api.getMarket(symbol, range), [symbol, range]);
  const symbols = Array.from(new Set([symbol, ...MARKET_SYMBOLS]));

  if (state.loading && !state.data) return <LoadingSpinner />;
  if (state.error && !state.data) return <ErrorState message={state.error} onRetry={state.reload} />;
  if (!state.data) return <ErrorState onRetry={state.reload} />;

  const m = state.data;
  const chartPoints = m.points.map((p) => ({
    date: p.date,
    open: Number(p.open),
    high: Number(p.high),
    low: Number(p.low),
    close: Number(p.close),
    volume: Number(p.volume),
  }));

  return (
    <div className="space-y-5">
      <Card
        title="Historical market overview"
        subtitle="Delayed / historical prices for learning — not live trading data"
        icon={<TrendingUp className="h-5 w-5" />}
        action={
          <div className="flex flex-wrap gap-2">
            <Select
              aria-label="Symbol"
              className="py-1.5 text-xs"
              options={symbols.map((s) => ({ value: s, label: s }))}
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
            />
            <Select
              aria-label="Range"
              className="py-1.5 text-xs"
              options={['1m', '3m', '6m', '1y'].map((r) => ({ value: r, label: r }))}
              value={range}
              onChange={(e) => setRange(e.target.value)}
            />
          </div>
        }
      >
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Badge tone="info">DELAYED / HISTORICAL</Badge>
          {m.is_sample && <Badge tone="warning">SAMPLE DATA</Badge>}
          <Badge tone="neutral">Source: {m.data_source}</Badge>
          <span className="text-[11px] text-muted">Last updated {formatDateTime(m.last_updated)}</span>
        </div>

        <div className="mb-5 flex flex-wrap items-end gap-6">
          <div>
            <p className="text-xs text-muted">{m.symbol} · {m.name}</p>
            <p className="mt-1 text-3xl font-bold tabular text-ink">
              {chartPoints.length ? formatINR(chartPoints[chartPoints.length - 1].close) : '—'}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-muted">Period change</p>
            <p className={`text-lg font-bold tabular ${m.change_pct >= 0 ? 'text-success' : 'text-error'}`}>
              {m.change_pct >= 0 ? '+' : ''}{m.change_pct.toFixed(2)}%
            </p>
          </div>
          <div>
            <p className="text-[11px] text-muted">Period high / low</p>
            <p className="text-sm font-semibold tabular text-ink">{formatINR(m.high)} / {formatINR(m.low)}</p>
          </div>
          <div>
            <p className="text-[11px] text-muted">Avg volume</p>
            <p className="text-sm font-semibold tabular text-ink">{Number(m.avg_volume).toLocaleString('en-IN')}</p>
          </div>
        </div>

        {chartPoints.length > 0 ? <OHLCChart points={chartPoints} /> : <EmptyState title="No historical points available" />}

        {m.explanation && <p className="mt-4 rounded-xl bg-surface/60 p-3 text-xs leading-relaxed text-muted">{m.explanation}</p>}
      </Card>

      {chartPoints.length > 0 && (
        <Card title="Recent OHLC records" subtitle="Open / high / low / close and traded volume">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-muted">
                <tr><th className="py-2.5 pr-4">Date</th><th className="py-2.5 pr-4 text-right">Open</th><th className="py-2.5 pr-4 text-right">High</th><th className="py-2.5 pr-4 text-right">Low</th><th className="py-2.5 pr-4 text-right">Close</th><th className="py-2.5 text-right">Volume</th></tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] tabular">
                {[...chartPoints].reverse().slice(0, 10).map((p, i) => (
                  <tr key={`${p.date}-${i}`}>
                    <td className="py-2.5 pr-4 text-muted">{formatDate(p.date)}</td>
                    <td className="py-2.5 pr-4 text-right">{formatINR(p.open)}</td>
                    <td className="py-2.5 pr-4 text-right text-success">{formatINR(p.high)}</td>
                    <td className="py-2.5 pr-4 text-right text-error">{formatINR(p.low)}</td>
                    <td className="py-2.5 pr-4 text-right font-semibold text-ink">{formatINR(p.close)}</td>
                    <td className="py-2.5 text-right text-muted">{m.points[m.points.length - 1 - i]?.volume?.toLocaleString('en-IN') ?? '—'}</td>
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

/* ---------------- (b) Virtual Portfolio ---------------- */

function VirtualPortfolio() {
  const { showToast } = useToast();
  const portfolio = useAsync<Portfolio>(() => api.getPortfolio(), []);
  const [busy, setBusy] = useState(false);
  const form = useForm<TradeValues>({
    resolver: zodResolver(tradeSchema),
    defaultValues: { symbol: 'RELIANCE', action: 'buy', quantity: 1, price: 0 },
  });

  const submit = form.handleSubmit(async (values) => {
    setBusy(true);
    try {
      await api.portfolioDecision({
        symbol: values.symbol,
        action: values.action,
        quantity: values.quantity,
        price: values.price,
      });
      showToast(`Simulated ${values.action} of ${values.quantity} ${values.symbol} recorded.`, 'success');
      portfolio.reload();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  });

  if (portfolio.loading && !portfolio.data) return <LoadingSpinner />;
  if (portfolio.error && !portfolio.data) return <ErrorState message={portfolio.error} onRetry={portfolio.reload} />;
  if (!portfolio.data) return <ErrorState onRetry={portfolio.reload} />;

  const p = portfolio.data;
  const pnlNum = Number(p.pnl);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        <Badge tone="primary">VIRTUAL PORTFOLIO — PRACTICE MONEY</Badge>
        <Badge tone="neutral">Orders simulate against historical prices</Badge>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card><p className="text-xs text-muted">Virtual balance</p><p className="mt-1.5 text-2xl font-bold tabular text-ink">{formatINR(p.virtual_balance)}</p></Card>
        <Card><p className="text-xs text-muted">Virtual cash</p><p className="mt-1.5 text-2xl font-bold tabular text-ink">{formatINR(p.cash)}</p></Card>
        <Card><p className="text-xs text-muted">Holdings value</p><p className="mt-1.5 text-2xl font-bold tabular text-ink">{formatINR(p.total_value)}</p></Card>
        <Card><p className="text-xs text-muted">Simulated P&amp;L</p><p className={`mt-1.5 text-2xl font-bold tabular ${pnlNum >= 0 ? 'text-success' : 'text-error'}`}>{pnlNum >= 0 ? '+' : ''}{formatINR(p.pnl)}</p></Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_1.2fr]">
        <Card title="Simulated buy / sell" subtitle="No real order is placed">
          <form onSubmit={(e: FormEvent) => void submit(e)} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Select
                label="Symbol"
                options={MARKET_SYMBOLS.map((s) => ({ value: s, label: s }))}
                error={form.formState.errors.symbol?.message}
                {...form.register('symbol')}
              />
              <Select label="Action" options={[{ value: 'buy', label: 'Buy (virtual)' }, { value: 'sell', label: 'Sell (virtual)' }]} {...form.register('action')} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input type="number" min={1} label="Quantity" error={form.formState.errors.quantity?.message} {...form.register('quantity')} />
              <Input type="number" step="0.01" min="0.01" label="Historical price (₹)" error={form.formState.errors.price?.message} {...form.register('price')} />
            </div>
            <p className="text-[11px] leading-relaxed text-muted">
              Check the Market Overview tab for the latest historical close price to use here.
            </p>
            <Button type="submit" loading={busy} fullWidth>Place simulated order</Button>
          </form>
        </Card>

        <Card title="Holdings" subtitle="Your practice positions">
          {p.holdings.length === 0 ? (
            <EmptyState title="No holdings yet" description="Place a virtual buy order to start practising." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-muted">
                  <tr><th className="py-2.5 pr-3">Symbol</th><th className="py-2.5 pr-3 text-right">Qty</th><th className="py-2.5 pr-3 text-right">Avg price</th><th className="py-2.5 pr-3 text-right">Current</th><th className="py-2.5 text-right">Value</th></tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] tabular">
                  {p.holdings.map((h) => (
                    <tr key={h.symbol}>
                      <td className="py-3 pr-3 font-semibold text-ink">{h.symbol}</td>
                      <td className="py-3 pr-3 text-right">{h.quantity}</td>
                      <td className="py-3 pr-3 text-right">{formatINR(h.avg_price)}</td>
                      <td className="py-3 pr-3 text-right">{formatINR(h.current_price)}</td>
                      <td className="py-3 text-right font-semibold text-ink">{formatINR(h.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-4 text-[11px] text-muted">Total invested: <span className="tabular text-ink">{formatINR(p.total_invested)}</span></p>
        </Card>
      </div>
    </div>
  );
}

/* ---------------- (c) Monthly Money Game ---------------- */

function MoneyGame() {
  const { showToast } = useToast();
  const [difficulty, setDifficulty] = useState<Difficulty>('beginner');
  const [session, setSession] = useState<GameSession | null>(null);
  const [feedback, setFeedback] = useState<ScenarioFeedback | null>(null);
  const [lessonsLearned, setLessonsLearned] = useState<string[]>([]);
  const [customAmount, setCustomAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const history = useAsync(() => api.getGameHistory(), []);

  const start = async (level: Difficulty = difficulty) => {
    setBusy(true);
    try {
      const created = await api.createGameSession({ difficulty: level });
      setSession(created);
      setFeedback(null);
      setLessonsLearned([]);
      setCustomAmount('');
      history.reload();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const decide = async (decision: ScenarioDecision) => {
    if (!session) return;
    const scenario = session.scenarios[session.decisions.length];
    if (!scenario) return;
    setBusy(true);
    try {
      const res = await api.submitScenario({
        session_id: session.id,
        scenario_id: scenario.id,
        decision,
        custom_amount: decision === 'reduce' && customAmount ? customAmount : undefined,
      });
      setSession(res.session);
      setFeedback(res.feedback);
      if (res.feedback?.educational_message) {
        setLessonsLearned((prev) => [...prev, res.feedback.educational_message]);
      }
      setCustomAmount('');
      if (res.session.status === 'completed') history.reload();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const currentScenario = session?.status === 'active' ? session.scenarios[session.decisions.length] : null;
  const completed = session?.status === 'completed';

  return (
    <div className="space-y-5">
      <Badge tone="primary">VIRTUAL MONEY PRACTICE · NO REAL SPENDING</Badge>

      <Card title="Start a monthly money scenario" subtitle="Make pay / skip / reduce decisions with a virtual allowance">
        <div className="flex flex-wrap items-end gap-3">
          <Select
            label="Difficulty"
            className="min-w-[180px]"
            options={[
              { value: 'beginner', label: 'Beginner' },
              { value: 'intermediate', label: 'Intermediate' },
              { value: 'advanced', label: 'Advanced' },
            ]}
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value as Difficulty)}
          />
          <Button loading={busy} onClick={() => void start()} leftIcon={<Gamepad2 className="h-4 w-4" />}>
            {session ? 'Start new game' : 'Play Game'}
          </Button>
        </div>
      </Card>

      {session && (
        <Card
          title={`Money Game · ${session.difficulty}`}
          subtitle={completed ? 'Scenario completed' : `Step ${session.decisions.length + 1} of ${session.scenarios.length}`}
          action={<Badge tone={completed ? 'success' : 'primary'}>{completed ? 'Completed' : 'Active'}</Badge>}
        >
          <div className="mb-5 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-surface p-3"><p className="text-[11px] text-muted">Starting allowance</p><p className="text-lg font-bold tabular text-ink">{formatINR(session.starting_allowance)}</p></div>
            <div className="rounded-xl bg-surface p-3"><p className="text-[11px] text-muted">Spent so far</p><p className="text-lg font-bold tabular text-primary">{formatINR(session.spent)}</p></div>
            <div className="rounded-xl bg-surface p-3"><p className="text-[11px] text-muted">Remaining virtual balance</p><p className="text-lg font-bold tabular text-success">{formatINR(session.remaining_balance)}</p></div>
          </div>

          {currentScenario ? (
            <div className="space-y-4 rounded-xl border border-white/[0.08] bg-surface/60 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="neutral">{currentScenario.category}</Badge>
                {currentScenario.essential ? <Badge tone="warning">Essential</Badge> : <Badge tone="info">Discretionary</Badge>}
                <span className="ml-auto text-lg font-bold tabular text-ink">{formatINR(currentScenario.amount)}</span>
              </div>
              <h3 className="text-base font-semibold text-ink">{currentScenario.title}</h3>
              <p className="text-sm leading-relaxed text-muted">{currentScenario.description}</p>
              {feedback && (
                <div className="rounded-lg border border-primary/25 bg-primary/10 p-3 text-xs">
                  <p className="font-semibold text-primary-soft">Last decision: {feedback.classification}</p>
                  <p className="mt-1 leading-relaxed text-muted">{feedback.educational_message}</p>
                  {feedback.probabilities && Object.keys(feedback.probabilities).length > 0 && (
                    <p className="mt-1.5 text-[11px] text-muted">
                      Prism probabilities: {Object.entries(feedback.probabilities).map(([k, v]) => `${k} ${(v * 100).toFixed(0)}%`).join(' · ')}
                      {feedback.source ? ` (${feedback.source})` : ''}
                    </p>
                  )}
                </div>
              )}
              <div className="flex flex-wrap items-end gap-2">
                <Button variant="success" size="sm" loading={busy} onClick={() => void decide('pay')}>Pay full</Button>
                <Button variant="ghost" size="sm" loading={busy} onClick={() => void decide('skip')}>Skip</Button>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  label="Reduce to (₹)"
                  className="w-36"
                  value={customAmount}
                  onChange={(e) => setCustomAmount(e.target.value)}
                />
                <Button variant="outline" size="sm" loading={busy} disabled={!customAmount} onClick={() => void decide('reduce')}>Pay reduced</Button>
              </div>
            </div>
          ) : completed ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-success/30 bg-success/10 p-4">
                <div>
                  <p className="text-xs font-medium text-success">Final remaining virtual balance</p>
                  <p className="mt-1 text-3xl font-bold tabular text-ink">{formatINR(session.remaining_balance)}</p>
                </div>
                <Button variant="secondary" size="sm" leftIcon={<RotateCcw className="h-4 w-4" />} onClick={() => void start(session.difficulty)}>
                  Replay
                </Button>
              </div>

              <div>
                <h4 className="mb-2 text-xs font-semibold text-muted">Category breakdown</h4>
                <div className="grid gap-2 sm:grid-cols-3">
                  {Object.entries(
                    session.decisions.reduce<Record<string, number>>((acc, d, idx) => {
                      const scenario = session.scenarios.find((s) => s.id === d.scenario_id) ?? session.scenarios[idx];
                      const cat = String(d.category ?? scenario?.category ?? 'Other');
                      const actual = d.custom_amount !== undefined
                        ? Number(d.custom_amount)
                        : d.decision === 'skip' ? 0 : Number(d.amount ?? scenario?.amount ?? 0);
                      acc[cat] = (acc[cat] ?? 0) + actual;
                      return acc;
                    }, {}),
                  ).map(([cat, amount]) => (
                    <div key={cat} className="rounded-lg bg-surface/60 p-3 text-xs">
                      <p className="text-muted">{cat}</p>
                      <p className="mt-0.5 font-semibold tabular text-ink">{formatINR(amount)}</p>
                    </div>
                  ))}
                  {session.decisions.length === 0 && <p className="text-xs text-muted">No decisions recorded.</p>}
                </div>
              </div>

              {lessonsLearned.length > 0 && (
                <div>
                  <h4 className="mb-2 text-xs font-semibold text-muted">Lessons learned</h4>
                  <ul className="space-y-2">
                    {lessonsLearned.map((lesson, i) => (
                      <li key={i} className="flex items-start gap-2 rounded-lg bg-surface/60 p-3 text-xs leading-relaxed text-muted">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                        {lesson}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : null}
        </Card>
      )}

      <Card title="Game history" subtitle="Your previous virtual scenarios">
        {history.loading && !history.data ? <LoadingSpinner /> : history.error ? <ErrorState message={history.error} onRetry={history.reload} /> : !history.data || history.data.items.length === 0 ? (
          <EmptyState title="No games played yet" description="Complete a scenario to see your history here." />
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {history.data.items.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                <div>
                  <p className="font-semibold capitalize text-ink">{s.difficulty} scenario</p>
                  <p className="text-[11px] text-muted">{formatDateTime(s.created_at)} · {s.decisions.length} decisions</p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-semibold tabular text-success">Left {formatINR(s.remaining_balance)}</span>
                  <Badge tone={s.status === 'completed' ? 'success' : 'warning'}>{s.status}</Badge>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

/* ---------------- (d) Stock Pattern Lessons ---------------- */

function PatternLessons() {
  const state = useAsync<{ lessons: Lesson[] }>(() => api.getLessons(), []);
  const [selected, setSelected] = useState<number | string | null>(null);

  if (state.loading && !state.data) return <LoadingSpinner />;
  if (state.error && !state.data) return <ErrorState message={state.error} onRetry={state.reload} />;
  const lessons = state.data?.lessons ?? [];
  const active = lessons.find((l) => l.id === selected) ?? lessons[0];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/35 bg-warning/10 px-4 py-3 text-xs text-warning">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        <span><strong>Past patterns do not predict future prices.</strong> These historical examples are for education only, not investment advice.</span>
      </div>

      {lessons.length === 0 ? (
        <Card><EmptyState title="No lessons available" description="Lessons will appear once loaded from the learning service." /></Card>
      ) : (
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
                    <span className="text-[10px] font-semibold uppercase tracking-wider opacity-70">Lesson {i + 1} · {lesson.topic}</span>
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
      )}
    </div>
  );
}

/* ---------------- (e) Quizzes ---------------- */

function Quizzes() {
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
          {quiz.options.map((option, i) => {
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
