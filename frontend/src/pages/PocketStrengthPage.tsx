import { Info, ShieldCheck, Sparkles } from 'lucide-react';
import { api } from '../services/api';
import { useAsync } from '../hooks/useAsync';
import type { PocketStrengthBreakdown } from '../types';
import { Badge, ErrorState, LoadingSpinner } from '../components/Feedback';
import { Card } from '../components/Card';
import { ProgressBar } from '../components/ProgressBar';
import { SimpleLineChart } from '../components/Charts';

export function PocketStrengthPage() {
  const state = useAsync<PocketStrengthBreakdown>(() => api.getPocketStrengthBreakdown(), []);

  if (state.loading && !state.data) return <LoadingSpinner />;
  if (state.error && !state.data) return <ErrorState message={state.error} onRetry={state.reload} />;
  if (!state.data) return <ErrorState onRetry={state.reload} />;

  const data = state.data;
  const weightsText = typeof data.weights_documented === 'string'
    ? data.weights_documented
    : Array.isArray(data.weights_documented)
      ? data.weights_documented.join(' · ')
      : Object.entries(data.weights_documented).map(([k, v]) => `${k}: ${Math.round(v * 100)}%`).join(' · ');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Pocket Strength</h1>
        <p className="mt-1 text-sm text-muted">An explainable financial habit score built from your own tracked notebook data.</p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning/35 bg-warning/10 px-5 py-3.5">
        <div className="flex items-start gap-2.5 text-xs leading-relaxed text-warning">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            <strong>Pocket Strength is NOT a credit score.</strong> It cannot affect loan eligibility or credit reports.
            Missing data is never penalised — dimensions simply contribute less evidence until you record information.
          </span>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[340px_1fr]">
        <Card className="flex flex-col items-center justify-center text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/15 text-primary">
            <ShieldCheck className="h-6 w-6" />
          </span>
          <p className="mt-4 text-xs font-medium uppercase tracking-wider text-muted">Your Pocket Strength</p>
          <div className="mt-2 flex h-40 w-40 items-center justify-center rounded-full border-[8px] border-primary/70 bg-surface">
            <div>
              <p className="text-5xl font-extrabold tabular text-ink">{data.score}</p>
              <p className="text-xs text-muted">out of 100</p>
            </div>
          </div>
          <Badge tone={data.score >= 75 ? 'success' : data.score >= 50 ? 'warning' : 'error'} className="mt-4">
            Grade: {data.grade}
          </Badge>
          <p className="mt-3 text-xs leading-relaxed text-muted">
            {data.weights_documented ? `Weights — ${weightsText}` : 'Scores are weighted across five money habits.'}
          </p>
          {data.updated_at && <p className="mt-2 text-[11px] text-muted/70">Last updated {data.updated_at.slice(0, 10)}</p>}
        </Card>

        <Card title="Dimension breakdown" subtitle="Each dimension is scored out of 100 with its weight and explanation">
          <div className="space-y-5">
            {data.dimensions.map((dim) => (
              <div key={dim.key} className="rounded-xl border border-white/[0.06] bg-surface/50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-ink">{dim.label}</h3>
                  <div className="flex items-center gap-2">
                    <Badge tone="neutral">{Math.round(dim.weight * 100)}% weight</Badge>
                    <span className="text-sm font-bold tabular text-primary">{dim.score}/100</span>
                  </div>
                </div>
                <div className="mt-3">
                  <ProgressBar value={dim.score} ariaLabel={dim.label} />
                </div>
                <p className="mt-2.5 text-xs leading-relaxed text-muted">{dim.explanation}</p>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Insights" subtitle="What is helping or holding back your score" icon={<Sparkles className="h-5 w-5" />}>
          {data.insights?.length ? (
            <ul className="space-y-3">
              {data.insights.map((insight, idx) => (
                <li key={idx} className="flex items-start gap-2.5 text-sm leading-relaxed text-muted">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                  {insight}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted">Record transactions and set a budget to unlock personalised insights.</p>
          )}
        </Card>

        <Card title="Underlying metrics" subtitle="Raw signals behind the dimensions">
          {data.metrics && Object.keys(data.metrics).length > 0 ? (
            <dl className="grid gap-3 sm:grid-cols-2">
              {Object.entries(data.metrics).map(([key, value]) => (
                <div key={key} className="rounded-xl bg-surface/60 p-3">
                  <dt className="text-[11px] text-muted">{key.replace(/_/g, ' ')}</dt>
                  <dd className="mt-1 text-sm font-semibold tabular text-ink">
                    {typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value ?? '—')}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="text-xs text-muted">No underlying metrics available yet.</p>
          )}
        </Card>
      </div>

      <Card title="Score history" subtitle="How your Pocket Strength has changed over time">
        {data.history?.length ? (
          <SimpleLineChart
            data={data.history.map((h) => ({ date: h.date, value: h.score }))}
            label="Pocket Strength"
            color="#0891B2"
            referenceLine={70}
            height={240}
          />
        ) : (
          <p className="text-xs text-muted">Score history will appear as your notebook data grows.</p>
        )}
      </Card>
    </div>
  );
}
