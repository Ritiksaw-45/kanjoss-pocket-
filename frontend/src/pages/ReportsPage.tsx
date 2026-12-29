import { useState } from 'react';
import { Download, FileBarChart, FileJson, PieChart, Sparkles, TrendingUp } from 'lucide-react';
import { api } from '../services/api';
import { useToast } from '../contexts/ToastContext';
import { useAsync } from '../hooks/useAsync';
import type { DashboardAnalyticsResponse, MonthlyReport, SpendingTrend } from '../types';
import { errorMessage, formatINR, formatMonth, monthOptions, percent } from '../utils/money';
import { Badge, EmptyState, ErrorState, LoadingSpinner } from '../components/Feedback';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Select } from '../components/FormFields';
import { CategoryDonutWithLegend, ClusterScatterChart, MonthlyBarChart, TrendScatterChart } from '../components/Charts';
import { ProgressBar } from '../components/ProgressBar';
import { KanjoosMascot } from '../components/KanjoosMascot';

function directionSummary(direction: SpendingTrend['direction']): { badge: string; text: string; tone: 'primary' | 'success' | 'neutral' } {
  if (direction === 'increasing') {
    return { badge: 'Trending upward', text: 'Your recorded daily spending has been edging up lately.', tone: 'primary' };
  }
  if (direction === 'decreasing') {
    return { badge: 'Trending downward', text: 'Your recorded daily spending has been easing down lately.', tone: 'success' };
  }
  return { badge: 'Steady', text: 'Your recorded daily spending has stayed fairly steady.', tone: 'neutral' };
}

export function ReportsPage() {
  const { showToast } = useToast();
  const [month, setMonth] = useState(monthOptions(12)[0]);
  const [downloading, setDownloading] = useState<'csv' | 'json' | null>(null);

  const report = useAsync<MonthlyReport>(() => api.getMonthlyReport(month), [month]);
  const analytics = useAsync<DashboardAnalyticsResponse>(() => api.getDashboardAnalytics(), []);

  const download = async (format: 'csv' | 'json') => {
    setDownloading(format);
    try {
      await api.downloadExport(format);
      showToast(`${format.toUpperCase()} export downloaded.`, 'success');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setDownloading(null);
    }
  };

  const r = report.data;
  const a = analytics.data;
  const donutData = (r?.category_breakdown ?? []).map((c) => ({ name: c.category, value: Number(c.amount) }));
  const trendSummary = a?.trend?.status === 'ready' ? directionSummary(a.trend.direction) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-3">
          <KanjoosMascot size="sm" mood="thinking" />
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-ink">Reports</h1>
            <p className="mt-1 text-sm text-muted">Monthly summaries, spending patterns and downloadable exports.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <Select
            aria-label="Report month"
            className="min-w-[170px] py-2 text-xs"
            options={monthOptions(12).map((m) => ({ value: m, label: formatMonth(m) }))}
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          />
          <Button variant="secondary" size="sm" loading={downloading === 'csv'} leftIcon={<Download className="h-4 w-4" />} onClick={() => void download('csv')}>
            CSV
          </Button>
          <Button variant="secondary" size="sm" loading={downloading === 'json'} leftIcon={<FileJson className="h-4 w-4" />} onClick={() => void download('json')}>
            JSON
          </Button>
        </div>
      </div>

      {report.loading && !r ? <LoadingSpinner /> : report.error && !r ? <ErrorState message={report.error} onRetry={report.reload} /> : r && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card><p className="text-xs text-muted">Income · {formatMonth(r.month)}</p><p className="mt-1.5 text-2xl font-bold tabular text-success">{formatINR(r.income)}</p></Card>
            <Card><p className="text-xs text-muted">Expenses</p><p className="mt-1.5 text-2xl font-bold tabular text-primary-soft">{formatINR(r.expenses)}</p></Card>
            <Card><p className="text-xs text-muted">Net</p><p className={`mt-1.5 text-2xl font-bold tabular ${Number(r.net) >= 0 ? 'text-success' : 'text-error'}`}>{formatINR(r.net)}</p></Card>
            <Card>
              <p className="text-xs text-muted">Budget utilization</p>
              <p className="mt-1.5 text-2xl font-bold tabular text-ink">{percent(r.utilization_pct)}</p>
              <div className="mt-2"><ProgressBar value={r.utilization_pct} height="sm" /></div>
              <p className="mt-1 text-[11px] text-muted">Limit {formatINR(r.budget_limit)}</p>
            </Card>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Category distribution" subtitle="Where your expenses went this month" icon={<PieChart className="h-5 w-5" />}>
              {donutData.length === 0 ? <EmptyState title="No category data for this month" /> : (
                <CategoryDonutWithLegend data={donutData} total={formatINR(r.expenses)} />
              )}
            </Card>

            <Card title="Insights & payment summary" subtitle="Generated from your recorded notebook" icon={<Sparkles className="h-5 w-5" />}>
              {r.insights?.length ? (
                <ul className="space-y-2 text-xs leading-relaxed text-muted">
                  {r.insights.map((insight, i) => (
                    <li key={i} className="flex items-start gap-2 rounded-lg bg-surface/60 p-2.5">
                      <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />{insight}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-xs text-muted">More insights appear as you record transactions.</p>}
              {Object.keys(r.payment_summary ?? {}).length > 0 && (
                <div className="mt-4 border-t border-white/[0.06] pt-3">
                  <p className="mb-2 text-xs font-semibold text-muted">Payment summary</p>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(r.payment_summary).map(([key, value]) => (
                      <Badge key={key} tone="neutral">
                        {key.replace(/_/g, ' ')}: {typeof value === 'string' && /^\d+\.\d{2}$/.test(value) ? formatINR(value) : String(value)}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </Card>
          </div>
        </>
      )}

      {/* Analytics: plain-language spending insights (personalization runs automatically in the background) */}
      {analytics.loading && !analytics.data ? <LoadingSpinner label="Loading insights…" /> : analytics.error && !analytics.data ? (
        <ErrorState message={analytics.error} onRetry={analytics.reload} />
      ) : a && (
        <div className="space-y-5">
          <Card title="Monthly comparison" subtitle="Income vs expenses across recorded months" icon={<TrendingUp className="h-5 w-5" />}>
            {(a.monthly_comparison?.length ?? 0) > 0 ? (
              <MonthlyBarChart data={a.monthly_comparison} />
            ) : (
              <EmptyState title="Not enough months to compare" description="Record transactions across multiple months to see comparisons." />
            )}
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Spending patterns" subtitle="How your recorded expenses group by amount and frequency" icon={<PieChart className="h-5 w-5" />}>
              {a.clusters?.status === 'ready' ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap gap-2">
                    <Badge tone="success">{a.clusters.clusters.length} spending patterns found</Badge>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {a.clusters.clusters.map((c) => (
                      <div key={c.label} className="rounded-xl bg-surface/60 p-3 text-xs">
                        <p className="font-semibold text-ink">{c.label}</p>
                        <p className="mt-1 text-muted">{c.count} transactions · avg {formatINR(c.avg_amount)}</p>
                      </div>
                    ))}
                  </div>
                  <ClusterScatterChart points={a.clusters.points} />
                  <p className="text-[11px] leading-relaxed text-muted">
                    Patterns are grouped from your own recorded amounts and timing — they describe past activity, not a forecast.
                  </p>
                </div>
              ) : (
                <EmptyState
                  icon={<FileBarChart className="h-5 w-5" />}
                  title="More expenses needed for spending patterns"
                  description="Record more transactions to see how your spending groups together."
                />
              )}
            </Card>

            <Card title="Daily spending direction" subtitle="How your day-to-day spending has moved" icon={<TrendingUp className="h-5 w-5" />}>
              {a.trend?.status === 'ready' && trendSummary ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap gap-2">
                    <Badge tone={trendSummary.tone}>{trendSummary.badge}</Badge>
                  </div>
                  <TrendScatterChart points={a.trend.points} />
                  <p className="text-xs leading-relaxed text-muted">{trendSummary.text}</p>
                  <p className="text-[11px] leading-relaxed text-muted">
                    Based only on your recorded history — it is not a prediction of future spending.
                  </p>
                </div>
              ) : (
                <EmptyState
                  icon={<TrendingUp className="h-5 w-5" />}
                  title="More daily records needed"
                  description="Record expenses across more days to see your spending direction."
                />
              )}
            </Card>
          </div>

          <Card title="Savings progress" subtitle="Snapshot from your savings goals">
            {a.savings_progress && Object.keys(a.savings_progress).length > 0 ? (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-3 text-xs">
                  {a.savings_progress.total_target !== undefined && <Badge tone="neutral">Target {formatINR(a.savings_progress.total_target)}</Badge>}
                  {a.savings_progress.total_saved !== undefined && <Badge tone="success">Saved {formatINR(a.savings_progress.total_saved)}</Badge>}
                  {a.savings_progress.progress_pct !== undefined && <Badge tone="primary">{percent(a.savings_progress.progress_pct)}</Badge>}
                </div>
                {a.savings_progress.progress_pct !== undefined && <ProgressBar value={a.savings_progress.progress_pct} />}
                {Array.isArray(a.savings_progress.goals) && a.savings_progress.goals.length > 0 && (
                  <ul className="space-y-2 text-xs">
                    {a.savings_progress.goals.map((g) => (
                      <li key={g.id} className="flex items-center justify-between rounded-lg bg-surface/60 px-3 py-2">
                        <span className="text-ink">{g.name}</span>
                        <span className="tabular text-muted">{formatINR(g.current_saved)} / {formatINR(g.target_amount)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : (
              <EmptyState title="No savings goal data yet" />
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
