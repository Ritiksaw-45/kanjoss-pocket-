import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDownLeft,
  ArrowRight,
  Bot,
  Calculator,
  GraduationCap,
  QrCode,
  RotateCcw,
  ScanLine,
  Send,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useToast } from '../contexts/ToastContext';
import { useAsync } from '../hooks/useAsync';
import { useMayuraChat } from '../hooks/useMayuraChat';
import type { DashboardResponse } from '../types';
import { formatDate, formatINR, percent } from '../utils/money';
import { Badge, EmptyState, ErrorState, LoadingSpinner } from '../components/Feedback';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { ProgressBar } from '../components/ProgressBar';
import { CategoryDonutWithLegend } from '../components/Charts';
import { ChatComposer, ChatMessages, TranslationBadge } from '../components/MayuraChatParts';
import { BudgetModal } from '../components/BudgetModal';

function DemoBanner({ onReset }: { onReset: () => Promise<void> }) {
  const [resetting, setResetting] = useState(false);
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning/40 bg-warning/10 px-5 py-3.5">
      <div className="flex items-start gap-3">
        <Badge tone="warning">FICTIONAL SAMPLE STUDENT ACCOUNT</Badge>
        <p className="text-xs leading-relaxed text-muted">
          Everything here is fictional sample data for exploration. No real money or real transactions are tracked.
        </p>
      </div>
      <Button
        size="sm"
        variant="outline"
        loading={resetting}
        leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
        onClick={async () => {
          setResetting(true);
          try {
            await onReset();
          } finally {
            setResetting(false);
          }
        }}
      >
        Reset demo data
      </Button>
    </div>
  );
}

export function DashboardPage() {
  const { user, resetDemo } = useAuth();
  const { showToast } = useToast();
  const { language } = useLanguage();
  const [budgetModalOpen, setBudgetModalOpen] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const chat = useMayuraChat();

  const dashboard = useAsync<DashboardResponse>(() => api.getDashboard(), []);

  const handleReset = async () => {
    try {
      const msg = await resetDemo();
      showToast(msg, 'success');
      dashboard.reload();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not reset demo data.', 'error');
    }
  };

  if (dashboard.loading && !dashboard.data) return <LoadingSpinner label="Preparing your money notebook…" />;
  if (dashboard.error && !dashboard.data) return <ErrorState message={dashboard.error} onRetry={dashboard.reload} />;
  if (!dashboard.data) return <ErrorState onRetry={dashboard.reload} />;

  const { wallet, budget, remaining_money: remaining, pocket_strength: strength, spending_analytics: analytics, invest_learn: learn } = dashboard.data;
  const donutData = analytics.by_category.map((c) => ({ name: c.category, value: Number(c.amount) }));
  const totalSpent = analytics.by_category.reduce((sum, c) => sum + Number(c.amount), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Your Money Notebook</h1>
          <p className="mt-1 text-sm text-muted">
            Hello{user?.name ? `, ${user.name}` : ''} — a clear view of what you have, what is planned, and what is left.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/remaining-money">
            <Button variant="secondary" size="sm" leftIcon={<Calculator className="h-4 w-4" />}>
              Remaining Money Calculator
            </Button>
          </Link>
          <Link to="/transactions">
            <Button size="sm" rightIcon={<ArrowRight className="h-4 w-4" />}>Add transaction</Button>
          </Link>
        </div>
      </div>

      {user?.is_demo && <DemoBanner onReset={handleReset} />}

      {/* Quick Actions: QR & P2P payments */}
      <Card title="Quick Actions" subtitle="Simulated peer-to-peer payments">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Link to="/scan-pay"><Button variant="secondary" fullWidth leftIcon={<ScanLine className="h-4 w-4" />}>Scan &amp; Pay</Button></Link>
          <Link to="/my-qr"><Button variant="secondary" fullWidth leftIcon={<QrCode className="h-4 w-4" />}>My QR</Button></Link>
          <Link to="/scan-pay"><Button variant="secondary" fullWidth leftIcon={<Send className="h-4 w-4" />}>Send Money</Button></Link>
          <Link to="/receive-money"><Button variant="secondary" fullWidth leftIcon={<ArrowDownLeft className="h-4 w-4" />}>Receive Money</Button></Link>
        </div>
      </Card>

      {/* Top 3 cards */}
      <div className="grid gap-5 lg:grid-cols-3">
        {/* 1. E-Wallet */}
        <Card
          title="E-Wallet"
          subtitle="Tracked balance across your recorded money"
          icon={<Wallet className="h-5 w-5" />}
          action={<Link to="/wallet" className="text-xs font-medium text-primary hover:underline">View Wallet →</Link>}
        >
          <div className="space-y-4">
            <div>
              <p className="text-xs text-muted">Current tracked balance</p>
              <p className="mt-1 text-3xl font-bold tabular tracking-tight text-ink">{formatINR(wallet.balance)}</p>
            </div>
            <div className="grid grid-cols-2 gap-3 rounded-xl bg-surface/70 p-3">
              <div>
                <p className="text-[11px] text-muted">Total income</p>
                <p className="mt-0.5 text-sm font-semibold tabular text-success">+{formatINR(wallet.total_income)}</p>
              </div>
              <div>
                <p className="text-[11px] text-muted">Total expenses</p>
                <p className="mt-0.5 text-sm font-semibold tabular text-error">−{formatINR(wallet.total_expenses)}</p>
              </div>
            </div>
            <div>
              <p className="mb-2 text-xs font-medium text-muted">Recent transactions</p>
              {wallet.recent_transactions && wallet.recent_transactions.length > 0 ? (
                <ul className="space-y-2">
                  {wallet.recent_transactions.slice(0, 3).map((t) => (
                    <li key={t.id} className="flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{t.description || t.category}</p>
                        <p className="text-[11px] text-muted">{t.category} · {formatDate(t.date)}</p>
                      </div>
                      <span className={`shrink-0 font-semibold tabular ${t.type === 'income' ? 'text-success' : 'text-ink'}`}>
                        {t.type === 'income' ? '+' : '−'}{formatINR(t.amount)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted">No transactions recorded yet.</p>
              )}
            </div>
            <Link to="/wallet"><Button variant="secondary" size="sm" fullWidth>View Wallet</Button></Link>
          </div>
        </Card>

        {/* 2. Monthly Budget */}
        <Card
          title="Monthly Budget"
          subtitle={budget.configured ? `${budget.period_start} to ${budget.period_end}` : 'Not configured yet'}
          icon={<Target className="h-5 w-5" />}
          action={
            budget.configured ? (
              <button type="button" onClick={() => setBudgetModalOpen(true)} className="text-xs font-medium text-primary hover:underline">
                Edit budget
              </button>
            ) : undefined
          }
        >
          {budget.configured ? (
            <div className="space-y-4">
              <div>
                <p className="text-xs text-muted">Total budget</p>
                <p className="mt-1 text-3xl font-bold tabular tracking-tight text-ink">{formatINR(budget.limit)}</p>
              </div>
              <div className="grid grid-cols-2 gap-3 rounded-xl bg-surface/70 p-3">
                <div>
                  <p className="text-[11px] text-muted">Spent</p>
                  <p className="mt-0.5 text-sm font-semibold tabular text-primary-soft">{formatINR(budget.spent)}</p>
                </div>
                <div>
                  <p className="text-[11px] text-muted">Remaining</p>
                  <p className="mt-0.5 text-sm font-semibold tabular text-success">{formatINR(budget.remaining)}</p>
                </div>
              </div>
              <ProgressBar value={budget.utilization_pct} label="Budget utilization" />
              {budget.by_category?.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {budget.by_category.slice(0, 4).map((c) => (
                    <div key={c.category} className="flex items-center justify-between text-[11px]">
                      <span className="text-muted">{c.category}</span>
                      <span className="tabular text-ink">{formatINR(c.spent)} / {formatINR(c.limit)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-sm leading-relaxed text-muted">
                Set a monthly spending plan to see utilization and get smarter daily allowance guidance.
              </p>
              <Button fullWidth leftIcon={<Target className="h-4 w-4" />} onClick={() => setBudgetModalOpen(true)}>
                Set up monthly budget
              </Button>
            </div>
          )}
        </Card>

        {/* 3. Remaining Money */}
        <Card
          title="Remaining Money"
          subtitle="Wallet balance vs budget remaining — clearly separated"
          icon={<Calculator className="h-5 w-5" />}
          action={<Link to="/remaining-money" className="text-xs font-medium text-primary hover:underline">Breakdown →</Link>}
        >
          <div className="space-y-3">
            <div className="rounded-xl border border-primary/25 bg-primary/10 p-3">
              <p className="text-[11px] font-medium text-primary-soft">Available after commitments</p>
              <p className="mt-0.5 text-2xl font-bold tabular text-ink">{formatINR(remaining.available_after_commitments)}</p>
            </div>
            <dl className="space-y-2 text-xs">
              <div className="flex justify-between gap-2"><dt className="text-muted">Wallet balance (total tracked)</dt><dd className="font-medium tabular text-ink">{formatINR(remaining.wallet_balance)}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted">Unpaid planned payments</dt><dd className="font-medium tabular text-warning">−{formatINR(remaining.unpaid_planned_payments)}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted">Money reserved for payments</dt><dd className="font-medium tabular text-muted">{formatINR(remaining.reserved_for_payments)}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted">Remaining budget (period limit − spent)</dt><dd className="font-medium tabular text-success">{formatINR(remaining.remaining_budget)}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted">Recommended daily allowance</dt><dd className="font-semibold tabular text-primary">{formatINR(remaining.daily_allowance)}/day</dd></div>
            </dl>
            {remaining.warnings.length > 0 && (
              <div className="rounded-lg bg-warning/10 px-3 py-2 text-[11px] text-warning">
                {remaining.warnings[0]}
              </div>
            )}
            <Link to="/remaining-money"><Button variant="secondary" size="sm" fullWidth>See full calculation</Button></Link>
          </div>
        </Card>
      </div>

      {/* Middle 2 panels */}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card
          title="Pocket Strength"
          subtitle="Explainable financial habit score · Not a credit score"
          icon={<ShieldCheck className="h-5 w-5" />}
          action={<Link to="/pocket-strength" className="text-xs font-medium text-primary hover:underline">Full breakdown →</Link>}
        >
          <div className="flex flex-wrap items-center gap-5">
            <div className="flex h-28 w-28 shrink-0 flex-col items-center justify-center rounded-full border-4 border-primary/70 bg-surface">
              <span className="text-3xl font-extrabold tabular text-ink">{strength.score}</span>
              <span className="text-[11px] text-muted">/ 100</span>
            </div>
            <div className="min-w-0 flex-1">
              <Badge tone={strength.score >= 75 ? 'success' : strength.score >= 50 ? 'warning' : 'error'}>
                Grade: {strength.grade}
              </Badge>
              <p className="mt-2 text-xs leading-relaxed text-muted">
                {strength.insights?.[0] ?? 'Your score improves as you record transactions, stay within budget and plan payments.'}
              </p>
            </div>
          </div>
          <div className="mt-5 space-y-3">
            {strength.dimensions.map((dim) => (
              <div key={dim.key}>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="text-muted">{dim.label}</span>
                  <span className="font-semibold tabular text-ink">{dim.score}/100 · {percent(dim.weight * 100, 0)} weight</span>
                </div>
                <ProgressBar value={dim.score} height="sm" ariaLabel={dim.label} />
              </div>
            ))}
          </div>
        </Card>

        <Card
          title="Spending Analytics"
          subtitle={`${analytics.transaction_count} recorded transaction${analytics.transaction_count === 1 ? '' : 's'}`}
          icon={<TrendingUp className="h-5 w-5" />}
        >
          {donutData.length === 0 ? (
            <EmptyState
              title="No spending to analyse yet"
              description="Record an expense to see your category breakdown here."
              action={<Link to="/transactions"><Button size="sm">Go to transactions</Button></Link>}
            />
          ) : (
            <CategoryDonutWithLegend data={donutData} total={formatINR(totalSpent)} />
          )}
        </Card>
      </div>

      {/* Bottom 2 panels */}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card
          title="Invest & Learn"
          subtitle="Virtual practice with delayed / historical market data"
          icon={<GraduationCap className="h-5 w-5" />}
          action={<Link to="/invest-learn" className="text-xs font-medium text-primary hover:underline">Open module →</Link>}
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="primary">VIRTUAL PORTFOLIO</Badge>
              <Badge tone="neutral">DELAYED / HISTORICAL</Badge>
              {learn.market_sample.is_sample && <Badge tone="warning">SAMPLE DATA</Badge>}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-surface p-3">
                <p className="text-[11px] text-muted">Virtual balance</p>
                <p className="mt-0.5 text-lg font-bold tabular text-ink">{formatINR(learn.virtual_balance)}</p>
              </div>
              <div className="rounded-xl bg-surface p-3">
                <p className="text-[11px] text-muted">Learning progress</p>
                <p className="mt-0.5 text-lg font-bold tabular text-primary">{percent(learn.learning_progress_pct, 0)}</p>
                <p className="text-[10px] text-muted">{learn.completed_lessons}/{learn.total_lessons} lessons</p>
              </div>
            </div>
            <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-surface/60 px-3 py-2.5 text-xs">
              <div>
                <span className="font-semibold text-ink">{learn.market_sample.symbol}</span>
                <span className="ml-2 text-muted">Historical sample move</span>
              </div>
              <span className={`font-semibold tabular ${learn.market_sample.change_pct >= 0 ? 'text-success' : 'text-error'}`}>
                {learn.market_sample.change_pct >= 0 ? '+' : ''}{learn.market_sample.change_pct.toFixed(2)}%
              </span>
            </div>
            <p className="text-[11px] leading-relaxed text-muted">
              Learn with virtual money and historical charts. Past patterns do not predict future prices.
            </p>
            <Link to="/invest-learn?tab=game">
              <Button fullWidth leftIcon={<Sparkles className="h-4 w-4" />}>Play Game</Button>
            </Link>
          </div>
        </Card>

        <Card
          title="Mayura AI Assistant"
          subtitle="Ask about your money in your language"
          icon={<Bot className="h-5 w-5" />}
          action={<Link to="/mayura" className="text-xs font-medium text-primary hover:underline">Full chat →</Link>}
        >
          <div className="space-y-4">
            <TranslationBadge translation={chat.translation} />
            <div className="max-h-64 overflow-y-auto">
              <ChatMessages messages={chat.messages} sending={chat.sending} />
            </div>
            <ChatComposer
              value={chatInput}
              onChange={setChatInput}
              onSend={(text) => chat.send(text, language)}
              sending={chat.sending}
              error={chat.error}
              language={language}
              onClear={chat.conversationId !== null ? () => void chat.clearConversation() : undefined}
            />
          </div>
        </Card>
      </div>

      <BudgetModal
        open={budgetModalOpen}
        onClose={() => setBudgetModalOpen(false)}
        budget={budget.configured ? budget : null}
        onSaved={dashboard.reload}
      />
    </div>
  );
}
