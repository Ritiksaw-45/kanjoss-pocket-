import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Download, Pencil, Plus, Search, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../services/api';
import { useToast } from '../contexts/ToastContext';
import { useAsync } from '../hooks/useAsync';
import type { PrismResponse, Transaction, TransactionSort, TransactionType } from '../types';
import { CATEGORIES, PAYMENT_METHODS } from '../utils/constants';
import { describeApiError, errorMessage, formatDate, formatINR, todayISO } from '../utils/money';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Input, Select, Textarea } from '../components/FormFields';
import { Badge, EmptyState, ErrorState, LoadingSpinner } from '../components/Feedback';
import { Modal } from '../components/Modal';

const schema = z.object({
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/, 'Enter a valid amount'),
  type: z.enum(['income', 'expense']),
  category: z.string().min(1, 'Choose a category'),
  date: z.string().min(10, 'Choose a date'),
  description: z.string().min(1, 'Add a description'),
  payment_method: z.string(),
  notes: z.string(),
});

type TxFormValues = z.infer<typeof schema>;

export function TransactionsPage() {
  const { showToast } = useToast();
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [category, setCategory] = useState('all');
  const [type, setType] = useState<'all' | TransactionType>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sort, setSort] = useState<TransactionSort>('date_desc');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [deleting, setDeleting] = useState<Transaction | null>(null);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [prism, setPrism] = useState<PrismResponse | null>(null);
  const [prismLoading, setPrismLoading] = useState(false);

  const filters = { q, category, type, date_from: dateFrom, date_to: dateTo, sort };
  const history = useAsync(
    () => api.getWalletHistory(filters),
    [q, category, type, dateFrom, dateTo, sort],
  );

  const form = useForm<TxFormValues>({
    resolver: zodResolver(schema),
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

  useEffect(() => {
    const qParam = params.get('q');
    if (qParam !== null) setQ(qParam);
  }, [params]);

  const openAdd = () => {
    setEditing(null);
    setPrism(null);
    form.reset({ amount: '', type: 'expense', category: 'Food', date: todayISO(), description: '', payment_method: 'UPI', notes: '' });
    setModalOpen(true);
  };

  const openEdit = (tx: Transaction) => {
    setEditing(tx);
    setPrism(null);
    form.reset({
      amount: tx.amount,
      type: tx.type,
      category: tx.category,
      date: tx.date,
      description: tx.description,
      payment_method: tx.payment_method ?? '',
      notes: tx.notes ?? '',
    });
    setModalOpen(true);
  };

  const save = form.handleSubmit(async (values) => {
    setBusy(true);
    try {
      const payload = {
        amount: values.amount,
        type: values.type,
        category: values.category,
        date: values.date,
        description: values.description,
        payment_method: values.payment_method || undefined,
        notes: values.notes || undefined,
      };
      if (editing) await api.updateTransaction(editing.id, payload);
      else await api.createTransaction(payload);
      showToast(editing ? 'Transaction updated.' : 'Transaction added.', 'success');
      setModalOpen(false);
      history.reload();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  });

  const confirmDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await api.deleteTransaction(deleting.id);
      showToast('Transaction deleted.', 'success');
      setDeleting(null);
      history.reload();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const suggestCategory = async () => {
    const description = form.getValues('description');
    if (!description.trim()) {
      showToast('Enter a description first so Prism can suggest a category.', 'info');
      return;
    }
    setPrismLoading(true);
    setPrism(null);
    try {
      const result = await api.prismClassify({ kind: 'expense_category', text: description });
      setPrism(result);
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setPrismLoading(false);
    }
  };

  const downloadCsv = async () => {
    setDownloading(true);
    try {
      await api.downloadExport('csv');
      showToast('CSV file downloaded.', 'success');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Transactions</h1>
          <p className="mt-1 text-sm text-muted">Search, filter, edit and export everything you have recorded.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" loading={downloading} leftIcon={<Download className="h-4 w-4" />} onClick={() => void downloadCsv()}>
            Download CSV
          </Button>
          <Button size="sm" leftIcon={<Plus className="h-4 w-4" />} onClick={openAdd}>Add transaction</Button>
        </div>
      </div>

      <Card>
        <div className="grid gap-3 md:grid-cols-3 lg:grid-cols-6">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search description or notes…"
              aria-label="Search transactions"
              className="input-base pl-9 text-xs"
            />
          </div>
          <Select
            aria-label="Category filter"
            options={[{ value: 'all', label: 'All categories' }, ...CATEGORIES.map((c) => ({ value: c, label: c }))]}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          />
          <Select
            aria-label="Type filter"
            options={[{ value: 'all', label: 'All types' }, { value: 'expense', label: 'Expenses' }, { value: 'income', label: 'Income' }]}
            value={type}
            onChange={(e) => setType(e.target.value as 'all' | TransactionType)}
          />
          <Select
            aria-label="Sort transactions"
            options={[
              { value: 'date_desc', label: 'Newest first' },
              { value: 'date_asc', label: 'Oldest first' },
              { value: 'amount_desc', label: 'Amount high → low' },
              { value: 'amount_asc', label: 'Amount low → high' },
            ]}
            value={sort}
            onChange={(e) => setSort(e.target.value as TransactionSort)}
          />
          <div className="flex gap-2">
            <Input type="date" aria-label="From date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="text-xs" />
            <Input type="date" aria-label="To date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="text-xs" />
          </div>
        </div>
      </Card>

      {history.loading && !history.data ? <LoadingSpinner /> : history.error ? <ErrorState message={history.error} onRetry={history.reload} /> : history.data && (
        <Card
          title={`${history.data.total} transaction${history.data.total === 1 ? '' : 's'}`}
          subtitle={`Income ${formatINR(history.data.summary.income)} · Expenses ${formatINR(history.data.summary.expense)}`}
        >
          {history.data.items.length === 0 ? (
            <EmptyState
              title="No matching transactions"
              description="Try clearing filters or add a new transaction."
              action={<Button size="sm" onClick={openAdd}>Add transaction</Button>}
            />
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-muted">
                      <th className="py-3 pr-4 font-medium">Description</th>
                      <th className="py-3 pr-4 font-medium">Category</th>
                      <th className="py-3 pr-4 font-medium">Date</th>
                      <th className="py-3 pr-4 font-medium">Method</th>
                      <th className="py-3 pr-4 text-right font-medium">Amount</th>
                      <th className="py-3 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {history.data.items.map((t) => (
                      <tr key={t.id} className="transition hover:bg-white/[0.03]">
                        <td className="py-3 pr-4">
                          <p className="font-medium text-ink">{t.description}</p>
                          {t.notes && <p className="text-[11px] text-muted">{t.notes}</p>}
                        </td>
                        <td className="py-3 pr-4"><Badge tone={t.type === 'income' ? 'success' : 'neutral'}>{t.category}</Badge></td>
                        <td className="py-3 pr-4 text-xs text-muted">{formatDate(t.date)}</td>
                        <td className="py-3 pr-4 text-xs text-muted">{t.payment_method || '—'}</td>
                        <td className={`py-3 pr-4 text-right font-semibold tabular ${t.type === 'income' ? 'text-success' : 'text-ink'}`}>
                          {t.type === 'income' ? '+' : '−'}{formatINR(t.amount)}
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex gap-1">
                            <button type="button" aria-label={`Edit ${t.description}`} onClick={() => openEdit(t)} className="rounded-lg p-1.5 text-muted hover:bg-white/10 hover:text-primary">
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button type="button" aria-label={`Delete ${t.description}`} onClick={() => setDeleting(t)} className="rounded-lg p-1.5 text-muted hover:bg-error/15 hover:text-error">
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile cards */}
              <ul className="space-y-3 md:hidden">
                {history.data.items.map((t) => (
                  <li key={t.id} className="rounded-xl border border-white/[0.06] bg-surface/60 p-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink">{t.description}</p>
                        <p className="mt-0.5 text-[11px] text-muted">{t.category} · {formatDate(t.date)}</p>
                      </div>
                      <span className={`shrink-0 text-sm font-semibold tabular ${t.type === 'income' ? 'text-success' : 'text-ink'}`}>
                        {t.type === 'income' ? '+' : '−'}{formatINR(t.amount)}
                      </span>
                    </div>
                    <div className="mt-3 flex items-center justify-between">
                      <span className="text-[11px] text-muted">{t.payment_method || 'No method'}</span>
                      <div className="flex gap-2">
                        <Button size="sm" variant="ghost" onClick={() => openEdit(t)} leftIcon={<Pencil className="h-3.5 w-3.5" />}>Edit</Button>
                        <Button size="sm" variant="ghost" onClick={() => setDeleting(t)} className="text-error" leftIcon={<Trash2 className="h-3.5 w-3.5" />}>Delete</Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      )}

      {/* Add / Edit modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit transaction' : 'Add transaction'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" form="tx-form" loading={busy}>{editing ? 'Save changes' : 'Add transaction'}</Button>
          </>
        }
      >
        <form id="tx-form" onSubmit={(e: FormEvent) => void save(e)} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="Type" options={[{ value: 'expense', label: 'Expense' }, { value: 'income', label: 'Income' }]} error={form.formState.errors.type?.message} {...form.register('type')} />
            <Input label="Amount (₹)" placeholder="0.00" inputMode="decimal" error={form.formState.errors.amount?.message} {...form.register('amount')} />
          </div>
          <Input label="Description" placeholder="What was this for?" error={form.formState.errors.description?.message} {...form.register('description')} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="Category" options={CATEGORIES.map((c) => ({ value: c, label: c }))} error={form.formState.errors.category?.message} {...form.register('category')} />
            <Input type="date" label="Date" error={form.formState.errors.date?.message} {...form.register('date')} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="Payment method" options={PAYMENT_METHODS.map((m) => ({ value: m, label: m }))} {...form.register('payment_method')} />
            <Textarea label="Notes (optional)" placeholder="Anything you want to remember" {...form.register('notes')} />
          </div>

          <div className="rounded-xl border border-primary/20 bg-surface/60 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="flex items-center gap-1.5 text-xs font-semibold text-primary-soft">
                  <Sparkles className="h-3.5 w-3.5" /> Prism category suggestion
                </p>
                <p className="mt-0.5 text-[11px] text-muted">Optional AI prediction from your description — always needs your confirmation.</p>
              </div>
              <Button size="sm" variant="outline" loading={prismLoading} onClick={() => void suggestCategory()}>
                Suggest category
              </Button>
            </div>
            {prism && (
              <div className="mt-3 rounded-lg bg-card p-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-muted">Predicted:</span>
                  <Badge tone="primary">{prism.predicted}</Badge>
                  <span className="text-muted">Confidence: {(prism.confidence * 100).toFixed(0)}%</span>
                  <Badge tone={prism.source === 'sarvam-prism' ? 'success' : 'neutral'}>{prism.source}</Badge>
                </div>
                {Object.keys(prism.probabilities ?? {}).length > 0 && (
                  <p className="mt-2 text-[11px] text-muted">
                    {Object.entries(prism.probabilities)
                      .slice(0, 4)
                      .map(([k, v]) => `${k} ${(v * 100).toFixed(0)}%`)
                      .join(' · ')}
                  </p>
                )}
                {prism.requires_confirmation ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-2.5">
                    <span className="text-[11px] text-warning">Confirmation required before applying.</span>
                    <Button
                      size="sm"
                      variant="success"
                      onClick={() => {
                        form.setValue('category', prism.predicted);
                        showToast(`Category set to ${prism.predicted}.`, 'success');
                      }}
                    >
                      Confirm {prism.predicted}
                    </Button>
                  </div>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="mt-2.5"
                    onClick={() => form.setValue('category', prism.predicted)}
                  >
                    Use {prism.predicted}
                  </Button>
                )}
                {describeApiError(prism.error) && (
                  <p className="mt-2 text-[11px] text-warning">{describeApiError(prism.error)}</p>
                )}
              </div>
            )}
          </div>
        </form>
      </Modal>

      {/* Delete confirmation */}
      <Modal
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title="Delete transaction?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)}>Cancel</Button>
            <Button variant="danger" loading={busy} onClick={() => void confirmDelete()}>Delete transaction</Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-muted">
          This permanently removes <span className="font-semibold text-ink">{deleting?.description}</span> ({formatINR(deleting?.amount)}) and recalculates your wallet, budget and spending analytics.
        </p>
      </Modal>
    </div>
  );
}
