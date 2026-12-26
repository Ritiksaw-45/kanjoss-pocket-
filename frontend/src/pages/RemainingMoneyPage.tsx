import { useState, type FormEvent } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Calculator, FlaskConical, Info, TriangleAlert } from 'lucide-react';
import { api } from '../services/api';
import { useToast } from '../contexts/ToastContext';
import { useAsync } from '../hooks/useAsync';
import type { RemainingMoney, WhatIfResponse } from '../types';
import { CATEGORIES } from '../utils/constants';
import { errorMessage, formatINR } from '../utils/money';
import { Badge, ErrorState, LoadingSpinner } from '../components/Feedback';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Input, Select } from '../components/FormFields';

const whatIfSchema = z.object({
  hypothetical_expense: z.string().regex(/^\d+(\.\d{1,2})?$/, 'Enter a valid hypothetical amount'),
  category: z.string(),
});

type WhatIfValues = z.infer<typeof whatIfSchema>;

export function RemainingMoneyPage() {
  const { showToast } = useToast();
  const [days, setDays] = useState<number | undefined>(undefined);
  const [whatIf, setWhatIf] = useState<WhatIfResponse | null>(null);
  const [simulating, setSimulating] = useState(false);
  const state = useAsync<RemainingMoney>(() => api.getRemainingMoney(days), [days]);

  const form = useForm<WhatIfValues>({
    resolver: zodResolver(whatIfSchema),
    defaultValues: { hypothetical_expense: '', category: 'Food' },
  });

  const simulate = form.handleSubmit(async (values) => {
    setSimulating(true);
    try {
      const result = await api.whatIf({
        hypothetical_expense: values.hypothetical_expense,
        category: values.category,
      });
      setWhatIf(result);
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setSimulating(false);
    }
  });

  const data = state.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Remaining Money</h1>
          <p className="mt-1 text-sm text-muted">A transparent, step-by-step view of what is truly available to spend.</p>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted">
          <span>Planning horizon</span>
          {[undefined, 7, 15, 30].map((d) => (
            <button
              key={d ?? 'auto'}
              type="button"
              onClick={() => { setDays(d); setWhatIf(null); }}
              className={`rounded-lg border px-2.5 py-1.5 font-medium transition ${
                days === d ? 'border-primary bg-primary/15 text-primary-soft' : 'border-white/10 bg-surface text-muted hover:text-ink'
              }`}
            >
              {d ? `${d}d` : 'Auto'}
            </button>
          ))}
        </div>
      </div>

      {state.loading && !data ? <LoadingSpinner /> : state.error && !data ? <ErrorState message={state.error} onRetry={state.reload} /> : data && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card className="border-primary/30 bg-primary/10">
              <p className="text-xs font-medium text-primary-soft">Available after commitments</p>
              <p className="mt-1.5 text-3xl font-bold tabular text-ink">{formatINR(data.available_after_commitments)}</p>
              <p className="mt-1 text-[11px] text-muted">Wallet balance − unpaid planned payments</p>
            </Card>
            <Card>
              <p className="text-xs text-muted">Wallet balance</p>
              <p className="mt-1.5 text-2xl font-bold tabular text-ink">{formatINR(data.wallet_balance)}</p>
              <p className="mt-1 text-[11px] text-muted">Total tracked money in your notebook</p>
            </Card>
            <Card>
              <p className="text-xs text-muted">Remaining budget</p>
              <p className="mt-1.5 text-2xl font-bold tabular text-success">{formatINR(data.remaining_budget)}</p>
              <p className="mt-1 text-[11px] text-muted">Budget limit − recorded expenses</p>
            </Card>
            <Card>
              <p className="text-xs text-muted">Recommended allowance</p>
              <p className="mt-1.5 text-2xl font-bold tabular text-primary">{formatINR(data.daily_allowance)}<span className="text-sm font-normal text-muted">/day</span></p>
              <p className="mt-1 text-[11px] text-muted">{formatINR(data.weekly_allowance)} per week · {data.days_left} days left</p>
            </Card>
          </div>

          {data.warnings.length > 0 && (
            <div className="rounded-2xl border border-warning/35 bg-warning/10 p-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-warning">
                <TriangleAlert className="h-4 w-4" /> Warnings
              </div>
              <ul className="mt-2 list-disc space-y-1 pl-6 text-xs leading-relaxed text-muted">
                {data.warnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </div>
          )}

          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Transparent calculation" subtitle="Every number shown in order, no hidden maths" icon={<Calculator className="h-5 w-5" />}>
              <div className="space-y-3">
                <div className="grid gap-2 rounded-xl bg-surface/70 p-4 text-sm">
                  <div className="flex justify-between gap-3"><span className="text-muted">Unpaid planned payments</span><span className="font-semibold tabular text-warning">{formatINR(data.unpaid_planned_payments)}</span></div>
                  <div className="flex justify-between gap-3"><span className="text-muted">Money reserved for payments</span><span className="font-semibold tabular text-ink">{formatINR(data.reserved_for_payments)}</span></div>
                  <div className="flex justify-between gap-3 border-t border-white/10 pt-2"><span className="font-medium text-ink">Available after commitments</span><span className="font-bold tabular text-primary">{formatINR(data.available_after_commitments)}</span></div>
                </div>
                <ol className="space-y-2">
                  {(data.calculation_steps ?? []).map((step, idx) => (
                    <li key={idx} className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.06] bg-surface/40 px-3.5 py-2.5 text-xs">
                      <span className="flex items-start gap-2 text-muted">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-bold text-primary">{idx + 1}</span>
                        {step.label}
                      </span>
                      <span className="shrink-0 font-semibold tabular text-ink">{formatINR(step.value)}</span>
                    </li>
                  ))}
                </ol>
                <div className="flex items-start gap-2 rounded-lg bg-surface/50 p-3 text-[11px] leading-relaxed text-muted">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                  <span>
                    <strong className="text-ink">Wallet balance</strong> is all tracked money. <strong className="text-ink">Remaining budget</strong> is your planned spending allowance for this period. They are different numbers on purpose — use the smaller, commitment-adjusted figure for day-to-day decisions.
                  </span>
                </div>
              </div>
            </Card>

            <Card title="What-if simulator" subtitle="Test a possible expense without changing your data" icon={<FlaskConical className="h-5 w-5" />}>
              <Badge tone="warning" className="mb-4">HYPOTHETICAL — NOT SAVED</Badge>
              <form onSubmit={(e: FormEvent) => void simulate(e)} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    label="Hypothetical expense (₹)"
                    placeholder="500.00"
                    inputMode="decimal"
                    error={form.formState.errors.hypothetical_expense?.message}
                    {...form.register('hypothetical_expense')}
                  />
                  <Select label="Category" options={CATEGORIES.map((c) => ({ value: c, label: c }))} {...form.register('category')} />
                </div>
                <Button type="submit" loading={simulating} fullWidth>Run simulation</Button>
              </form>

              {whatIf && (
                <div className="mt-5 space-y-3 rounded-xl border border-primary/30 bg-surface/70 p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-primary-soft">Scenario result</span>
                    <Badge tone="warning">HYPOTHETICAL — NOT SAVED</Badge>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <div className="rounded-lg bg-card p-3">
                      <p className="text-[11px] text-muted">Wallet balance</p>
                      <p className="mt-0.5 text-sm font-bold tabular text-error">{whatIf.difference.wallet_balance_delta}</p>
                      <p className="text-[10px] text-muted">New {formatINR(whatIf.scenario.wallet_balance)}</p>
                    </div>
                    <div className="rounded-lg bg-card p-3">
                      <p className="text-[11px] text-muted">Budget remaining</p>
                      <p className="mt-0.5 text-sm font-bold tabular text-error">{whatIf.difference.budget_remaining_delta}</p>
                      <p className="text-[10px] text-muted">New {formatINR(whatIf.scenario.remaining_budget)}</p>
                    </div>
                    <div className="rounded-lg bg-card p-3">
                      <p className="text-[11px] text-muted">Daily allowance</p>
                      <p className="mt-0.5 text-sm font-bold tabular text-error">{whatIf.difference.daily_allowance_delta}</p>
                      <p className="text-[10px] text-muted">New {formatINR(whatIf.scenario.daily_allowance)}/day</p>
                    </div>
                  </div>
                  <p className="text-[11px] text-muted">
                    Available after commitments in this scenario: <strong className="tabular text-ink">{formatINR(whatIf.scenario.available_after_commitments)}</strong> (baseline {formatINR(whatIf.baseline.available_after_commitments)}).
                  </p>
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
