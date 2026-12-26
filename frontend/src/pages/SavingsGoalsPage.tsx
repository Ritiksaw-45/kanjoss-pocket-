import { useState, type FormEvent } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Coins, FlaskConical, Pencil, Plus, Target } from 'lucide-react';
import { api } from '../services/api';
import { useToast } from '../contexts/ToastContext';
import { useAsync } from '../hooks/useAsync';
import type { Contribution, Goal, GoalSimulation } from '../types';
import { errorMessage, formatDate, formatINR, percent } from '../utils/money';
import { Badge, EmptyState, ErrorState, LoadingSpinner } from '../components/Feedback';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Input, Textarea } from '../components/FormFields';
import { Modal } from '../components/Modal';
import { ProgressBar } from '../components/ProgressBar';

const goalSchema = z.object({
  name: z.string().min(2, 'Enter a goal name'),
  target_amount: z.string().regex(/^\d+(\.\d{1,2})?$/, 'Enter a valid target amount'),
  current_saved: z.string().regex(/^\d*(\.\d{1,2})?$/, 'Enter a valid amount'),
  target_date: z.string(),
  description: z.string(),
});

type GoalValues = z.infer<typeof goalSchema>;

const contributionSchema = z.object({
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/, 'Enter a valid amount'),
  note: z.string(),
});

type ContributionValues = z.infer<typeof contributionSchema>;

const simulationSchema = z.object({
  goal_id: z.string(),
  monthly_contribution: z.string().regex(/^\d+(\.\d{1,2})?$/, 'Enter a valid amount'),
  months: z.coerce.number().int().min(1).max(240),
});

type SimulationValues = z.infer<typeof simulationSchema>;

export function SavingsGoalsPage() {
  const { showToast } = useToast();
  const state = useAsync(() => api.getSavingsGoals(), []);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Goal | null>(null);
  const [selectedGoal, setSelectedGoal] = useState<Goal | null>(null);
  const [history, setHistory] = useState<Contribution[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [busy, setBusy] = useState(false);
  const [projection, setProjection] = useState<GoalSimulation | null>(null);

  const goalForm = useForm<GoalValues>({
    resolver: zodResolver(goalSchema),
    defaultValues: { name: '', target_amount: '', current_saved: '0.00', target_date: '', description: '' },
  });

  const contributionForm = useForm<ContributionValues>({
    resolver: zodResolver(contributionSchema),
    defaultValues: { amount: '', note: '' },
  });

  const simForm = useForm<SimulationValues>({
    resolver: zodResolver(simulationSchema),
    defaultValues: { goal_id: '', monthly_contribution: '1000.00', months: 6 },
  });

  const openAdd = () => {
    setEditing(null);
    goalForm.reset({ name: '', target_amount: '', current_saved: '0.00', target_date: '', description: '' });
    setModalOpen(true);
  };

  const openEdit = (goal: Goal) => {
    setEditing(goal);
    goalForm.reset({
      name: goal.name,
      target_amount: goal.target_amount,
      current_saved: goal.current_saved,
      target_date: goal.target_date ?? '',
      description: goal.description ?? '',
    });
    setModalOpen(true);
  };

  const saveGoal = goalForm.handleSubmit(async (values) => {
    setBusy(true);
    try {
      const payload = {
        name: values.name,
        target_amount: values.target_amount,
        current_saved: values.current_saved || '0.00',
        target_date: values.target_date || undefined,
        description: values.description || undefined,
      };
      if (editing) await api.updateSavingsGoal(editing.id, payload);
      else await api.createSavingsGoal(payload);
      showToast(editing ? 'Goal updated.' : 'Savings goal created.', 'success');
      setModalOpen(false);
      state.reload();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  });

  const selectGoal = async (goal: Goal) => {
    setSelectedGoal(goal);
    setProjection(null);
    simForm.setValue('goal_id', String(goal.id));
    setLoadingHistory(true);
    try {
      const res = await api.getContributionHistory(goal.id);
      setHistory(res.items ?? []);
    } catch (err) {
      showToast(errorMessage(err), 'error');
      setHistory([]);
    } finally {
      setLoadingHistory(false);
    }
  };

  const addContribution = contributionForm.handleSubmit(async (values) => {
    if (!selectedGoal) return;
    setBusy(true);
    try {
      await api.addContribution(selectedGoal.id, { amount: values.amount, note: values.note || undefined });
      showToast('Contribution recorded in your goal notebook.', 'success');
      contributionForm.reset({ amount: '', note: '' });
      state.reload();
      await selectGoal(selectedGoal);
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  });

  const simulate = simForm.handleSubmit(async (values) => {
    const goal = state.data?.items.find((g) => String(g.id) === values.goal_id);
    if (!goal) return;
    setBusy(true);
    try {
      const result = await api.simulateGoal({
        goal_id: goal.id,
        target_amount: goal.target_amount,
        current_saved: goal.current_saved,
        monthly_contribution: values.monthly_contribution,
        months: values.months,
      });
      setProjection(result);
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Savings Goals</h1>
          <p className="mt-1 text-sm text-muted">Track progress toward what matters — nothing is automatically moved from your wallet.</p>
        </div>
        <Button size="sm" leftIcon={<Plus className="h-4 w-4" />} onClick={openAdd}>Create goal</Button>
      </div>

      <div className="rounded-2xl border border-info/30 bg-sky-400/10 px-5 py-3 text-xs leading-relaxed text-muted">
        <strong className="text-ink">Notebook tracking only:</strong> Contributions are recorded manually in your plan. No real bank transfer or automatic debit happens.
      </div>

      {state.loading && !state.data ? <LoadingSpinner /> : state.error && !state.data ? <ErrorState message={state.error} onRetry={state.reload} /> : state.data && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Card><p className="text-xs text-muted">Total target</p><p className="mt-1 text-2xl font-bold tabular text-ink">{formatINR(state.data.total_target)}</p></Card>
            <Card><p className="text-xs text-muted">Total saved (tracked)</p><p className="mt-1 text-2xl font-bold tabular text-success">{formatINR(state.data.total_saved)}</p></Card>
          </div>

          {state.data.items.length === 0 ? (
            <Card><EmptyState icon={<Target className="h-5 w-5" />} title="No savings goals yet" description="Create a goal and record contributions as you set money aside." action={<Button size="sm" onClick={openAdd}>Create your first goal</Button>} /></Card>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {state.data.items.map((goal) => (
                <Card key={goal.id} className={selectedGoal?.id === goal.id ? 'border-primary/50' : ''}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold text-ink">{goal.name}</h3>
                      {goal.description && <p className="mt-0.5 text-xs text-muted">{goal.description}</p>}
                    </div>
                    <button type="button" aria-label={`Edit ${goal.name}`} onClick={() => openEdit(goal)} className="rounded-lg p-1.5 text-muted hover:bg-white/10 hover:text-primary">
                      <Pencil className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="mt-4">
                    <ProgressBar value={goal.progress_pct} label="Progress" />
                  </div>
                  <dl className="mt-4 space-y-1.5 text-xs">
                    <div className="flex justify-between"><dt className="text-muted">Saved</dt><dd className="font-semibold tabular text-success">{formatINR(goal.current_saved)}</dd></div>
                    <div className="flex justify-between"><dt className="text-muted">Target</dt><dd className="font-semibold tabular text-ink">{formatINR(goal.target_amount)}</dd></div>
                    <div className="flex justify-between"><dt className="text-muted">Remaining</dt><dd className="font-semibold tabular text-ink">{formatINR(goal.remaining_amount)}</dd></div>
                    {goal.target_date && <div className="flex justify-between"><dt className="text-muted">Target date</dt><dd className="text-ink">{formatDate(goal.target_date)}</dd></div>}
                  </dl>
                  <Button variant={selectedGoal?.id === goal.id ? 'secondary' : 'outline'} size="sm" fullWidth className="mt-4" onClick={() => void selectGoal(goal)}>
                    {selectedGoal?.id === goal.id ? 'Selected' : 'Manage contributions'}
                  </Button>
                </Card>
              ))}
            </div>
          )}

          {selectedGoal && (
            <div className="grid gap-5 lg:grid-cols-2">
              <Card title={`Contributions · ${selectedGoal.name}`} subtitle="Record money you set aside" icon={<Coins className="h-5 w-5" />}>
                <form onSubmit={(e: FormEvent) => void addContribution(e)} className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Input label="Amount (₹)" placeholder="0.00" inputMode="decimal" error={contributionForm.formState.errors.amount?.message} {...contributionForm.register('amount')} />
                    <Input label="Note (optional)" placeholder="e.g. Weekly set-aside" {...contributionForm.register('note')} />
                  </div>
                  <Button type="submit" size="sm" loading={busy}>Record contribution</Button>
                </form>
                <div className="mt-5 border-t border-white/[0.06] pt-4">
                  <h4 className="mb-3 text-xs font-semibold text-muted">Contribution history</h4>
                  {loadingHistory ? <LoadingSpinner label="Loading history…" /> : history.length === 0 ? (
                    <p className="text-xs text-muted">No contributions recorded for this goal yet.</p>
                  ) : (
                    <ul className="space-y-2">
                      {history.map((c) => (
                        <li key={c.id} className="flex items-start justify-between gap-2 rounded-lg bg-surface/60 px-3 py-2 text-xs">
                          <div>
                            <p className="font-medium text-ink">{c.note || 'Contribution'}</p>
                            <p className="text-[11px] text-muted">{formatDate(c.created_at)}</p>
                          </div>
                          <span className="font-semibold tabular text-success">+{formatINR(c.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </Card>

              <Card title="Contribution projection" subtitle="Hypothetical future estimate" icon={<FlaskConical className="h-5 w-5" />}>
                <Badge tone="warning" className="mb-4">HYPOTHETICAL — NOT SAVED</Badge>
                <form onSubmit={(e: FormEvent) => void simulate(e)} className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Input label="Monthly contribution (₹)" placeholder="1000.00" inputMode="decimal" error={simForm.formState.errors.monthly_contribution?.message} {...simForm.register('monthly_contribution')} />
                    <Input type="number" label="Months" min={1} max={240} error={simForm.formState.errors.months?.message} {...simForm.register('months')} />
                  </div>
                  <Button type="submit" size="sm" variant="secondary" loading={busy}>Simulate projection</Button>
                </form>
                {projection && (
                  <div className="mt-4 rounded-xl border border-primary/25 bg-surface/70 p-4 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-primary-soft">Projected amount</span>
                      <Badge tone="warning">Hypothetical</Badge>
                    </div>
                    <p className="mt-2 text-2xl font-bold tabular text-ink">{formatINR(projection.projected_amount)}</p>
                    <p className="mt-2 text-muted">
                      Projected goal progress: <strong className="text-ink">{percent(projection.progress_pct)}</strong> ·{' '}
                      {projection.months_to_target !== null
                        ? `Estimated ${projection.months_to_target} month${projection.months_to_target === 1 ? '' : 's'} to target`
                        : 'Target not reached in this horizon'}
                    </p>
                    <p className="mt-2 text-[11px] text-muted">Projection is a simple calculation based on your inputs and does not guarantee returns or move any money.</p>
                  </div>
                )}
              </Card>
            </div>
          )}
        </>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit savings goal' : 'Create savings goal'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" form="goal-form" loading={busy}>{editing ? 'Save changes' : 'Create goal'}</Button>
          </>
        }
      >
        <form id="goal-form" onSubmit={(e: FormEvent) => void saveGoal(e)} className="space-y-4">
          <Input label="Goal name" placeholder="e.g. New laptop" error={goalForm.formState.errors.name?.message} {...goalForm.register('name')} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Target amount (₹)" placeholder="25000.00" inputMode="decimal" error={goalForm.formState.errors.target_amount?.message} {...goalForm.register('target_amount')} />
            <Input label="Already saved (₹)" placeholder="0.00" inputMode="decimal" error={goalForm.formState.errors.current_saved?.message} {...goalForm.register('current_saved')} />
          </div>
          <Input type="date" label="Target date (optional)" {...goalForm.register('target_date')} />
          <Textarea label="Description (optional)" {...goalForm.register('description')} />
        </form>
      </Modal>
    </div>
  );
}
