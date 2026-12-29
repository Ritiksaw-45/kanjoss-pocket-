import { useState } from 'react';
import { Link } from 'react-router-dom';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { ArrowDownLeft, ArrowUpRight, Download, FileBarChart, Plus, SlidersHorizontal, Wallet } from 'lucide-react';
import { api } from '../services/api';
import { useToast } from '../contexts/ToastContext';
import { useAsync } from '../hooks/useAsync';
import type { Settings, WalletSummary } from '../types';
import { CATEGORIES, PAYMENT_METHODS } from '../utils/constants';
import { errorMessage, formatDate, formatINR, todayISO } from '../utils/money';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Input, Select } from '../components/FormFields';
import { EmptyState, ErrorState, LoadingSpinner } from '../components/Feedback';
import { KanjoosMascot } from '../components/KanjoosMascot';
import { PremiumWalletCard } from '../components/PremiumWalletCard';

const txSchema = z.object({
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/, 'Enter a valid positive amount'),
  type: z.enum(['income', 'expense']),
  category: z.string().min(1, 'Choose a category'),
  date: z.string().min(10, 'Choose a date'),
  description: z.string().min(1, 'Add a short description'),
  payment_method: z.string(),
  notes: z.string(),
});

type TxValues = z.infer<typeof txSchema>;

const startingSchema = z.object({
  starting_balance: z.string().regex(/^\d+(\.\d{1,2})?$/, 'Enter a valid amount'),
});

type StartingValues = z.infer<typeof startingSchema>;

export function WalletPage() {
  const { showToast } = useToast();
  const wallet = useAsync<WalletSummary>(() => api.getWallet(), []);
  const settings = useAsync<Settings>(() => api.getSettings(), []);
  const [downloading, setDownloading] = useState(false);

  const txForm = useForm<TxValues>({
    resolver: zodResolver(txSchema),
    defaultValues: {
      amount: '',
      type: 'expense',
      category: 'Food',
      date: todayISO(),
      description: '',
      payment_method: 'UPI',
      notes: '',
    },
  });

  const startingForm = useForm<StartingValues>({
    resolver: zodResolver(startingSchema),
    defaultValues: { starting_balance: '0.00' },
  });

  const currentStarting = settings.data?.starting_balance ?? wallet.data?.starting_balance ?? '0.00';
  const prefilledStarting = startingForm.getValues('starting_balance') === '0.00' && currentStarting !== '0.00'
    ? currentStarting
    : startingForm.getValues('starting_balance');

  const onSubmitTx = txForm.handleSubmit(async (values) => {
    try {
      await api.createTransaction({
        amount: values.amount,
        type: values.type,
        category: values.category,
        date: values.date,
        description: values.description,
        payment_method: values.payment_method || undefined,
        notes: values.notes || undefined,
      });
      showToast('Transaction recorded.', 'success');
      txForm.reset({ amount: '', type: values.type, category: values.category, date: todayISO(), description: '', payment_method: values.payment_method, notes: '' });
      wallet.reload();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  });

  const onSubmitStarting = startingForm.handleSubmit(async (values) => {
    try {
      await api.updateSettings({ starting_balance: values.starting_balance });
      showToast('Starting balance updated.', 'success');
      wallet.reload();
      settings.reload();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  });

  const download = async () => {
    setDownloading(true);
    try {
      await api.downloadExport('csv');
      showToast('CSV export downloaded.', 'success');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-3">
          <KanjoosMascot size="md" mood="celebrate" />
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-ink">E-Wallet</h1>
            <p className="mt-1 text-sm text-muted">Your tracked money notebook — starting balance plus recorded income and expenses.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" loading={downloading} leftIcon={<Download className="h-4 w-4" />} onClick={() => void download()}>
            Download CSV
          </Button>
          <Link to="/reports"><Button size="sm" leftIcon={<FileBarChart className="h-4 w-4" />}>Reports</Button></Link>
        </div>
      </div>

      {wallet.error && <ErrorState message={wallet.error} onRetry={wallet.reload} />}
      {wallet.loading && !wallet.data ? <LoadingSpinner /> : wallet.data && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <PremiumWalletCard
              className="sm:col-span-2 xl:col-span-2"
              balance={wallet.data.balance}
              totalIncome={wallet.data.total_income}
              totalExpenses={wallet.data.total_expenses}
            />
            <Card>
              <p className="text-xs text-muted">Starting balance</p>
              <p className="mt-2 text-2xl font-bold tabular text-ink">{formatINR(wallet.data.starting_balance)}</p>
              <p className="mt-1 text-[11px] text-muted">Editable in Settings below</p>
            </Card>
            <Card>
              <p className="text-xs text-muted">Total income</p>
              <p className="mt-2 flex items-center gap-1.5 text-2xl font-bold tabular text-success">
                <ArrowDownLeft className="h-5 w-5" />{formatINR(wallet.data.total_income)}
              </p>
            </Card>
            <Card>
              <p className="text-xs text-muted">Total expenses</p>
              <p className="mt-2 flex items-center gap-1.5 text-2xl font-bold tabular text-error">
                <ArrowUpRight className="h-5 w-5" />{formatINR(wallet.data.total_expenses)}
              </p>
            </Card>
          </div>

          <div className="grid gap-5 lg:grid-cols-[1.1fr_1fr]">
            <Card title="Add income or expense" subtitle="Every entry updates your wallet, budget and analytics" icon={<Plus className="h-5 w-5" />}>
              <form onSubmit={(e) => void onSubmitTx(e)} className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Select
                    label="Type"
                    options={[{ value: 'expense', label: 'Expense' }, { value: 'income', label: 'Income' }]}
                    error={txForm.formState.errors.type?.message}
                    {...txForm.register('type')}
                  />
                  <Input
                    label="Amount (₹)"
                    placeholder="0.00"
                    inputMode="decimal"
                    leftAdornment={<span className="font-semibold">₹</span>}
                    error={txForm.formState.errors.amount?.message}
                    {...txForm.register('amount')}
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Select
                    label="Category"
                    options={CATEGORIES.map((c) => ({ value: c, label: c }))}
                    error={txForm.formState.errors.category?.message}
                    {...txForm.register('category')}
                  />
                  <Input type="date" label="Date" error={txForm.formState.errors.date?.message} {...txForm.register('date')} />
                </div>
                <Input
                  label="Description"
                  placeholder="e.g. Hostel lunch"
                  error={txForm.formState.errors.description?.message}
                  {...txForm.register('description')}
                />
                <div className="grid gap-3 sm:grid-cols-2">
                  <Select
                    label="Payment method"
                    options={PAYMENT_METHODS.map((m) => ({ value: m, label: m }))}
                    {...txForm.register('payment_method')}
                  />
                  <Input label="Notes (optional)" placeholder="Optional detail" {...txForm.register('notes')} />
                </div>
                <Button type="submit" loading={txForm.formState.isSubmitting} fullWidth leftIcon={<Plus className="h-4 w-4" />}>
                  Record transaction
                </Button>
              </form>
            </Card>

            <div className="space-y-5">
              <Card title="Starting balance" subtitle="Set the tracked opening amount for your wallet" icon={<SlidersHorizontal className="h-5 w-5" />}>
                <form onSubmit={(e) => void onSubmitStarting(e)} className="space-y-3">
                  <Input
                    label="Starting balance (₹)"
                    placeholder="0.00"
                    inputMode="decimal"
                    value={prefilledStarting}
                    onChange={(e) => startingForm.setValue('starting_balance', e.target.value)}
                    error={startingForm.formState.errors.starting_balance?.message}
                    hint="Changing this recalculates your tracked wallet balance. It does not move real money."
                  />
                  <Button type="submit" variant="secondary" loading={startingForm.formState.isSubmitting}>
                    Save starting balance
                  </Button>
                </form>
              </Card>

              <Card
                title="Recent transactions"
                icon={<Wallet className="h-5 w-5" />}
                action={<Link to="/transactions" className="text-xs font-medium text-primary hover:underline">Manage all →</Link>}
              >
                <TransactionBrief />
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function TransactionBrief() {
  const history = useAsync(() => api.getWalletHistory({ sort: 'date_desc' }), []);
  if (history.loading && !history.data) return <LoadingSpinner label="Loading transactions…" />;
  if (history.error) return <ErrorState message={history.error} onRetry={history.reload} />;
  if (!history.data || history.data.items.length === 0) {
    return <EmptyState title="No transactions yet" description="Add your first income or expense to get started." />;
  }
  return (
    <ul className="divide-y divide-white/[0.06]">
      {history.data.items.slice(0, 6).map((t) => (
        <li key={t.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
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
  );
}
