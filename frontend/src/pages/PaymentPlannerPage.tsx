import { useMemo, useState, type FormEvent } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Pencil, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { api } from '../services/api';
import { useToast } from '../contexts/ToastContext';
import { useAsync } from '../hooks/useAsync';
import type { Payment, PaymentFrequency } from '../types';
import { CATEGORIES } from '../utils/constants';
import { errorMessage, formatDate, formatINR, isDueSoon, monthGrid, subMoney, todayISO } from '../utils/money';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Input, Select, Textarea } from '../components/FormFields';
import { Badge, EmptyState, ErrorState, LoadingSpinner } from '../components/Feedback';
import { Modal } from '../components/Modal';

const schema = z.object({
  title: z.string().min(2, 'Enter a payment title'),
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/, 'Enter a valid amount'),
  category: z.string().min(1, 'Choose a category'),
  due_date: z.string().min(10, 'Choose a due date'),
  frequency: z.enum(['one_time', 'weekly', 'monthly']),
  description: z.string(),
});

type FormValues = z.infer<typeof schema>;

export function PaymentPlannerPage() {
  const { showToast } = useToast();
  const [status, setStatus] = useState<'all' | 'planned' | 'paid'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Payment | null>(null);
  const [marking, setMarking] = useState<Payment | null>(null);
  const [deleting, setDeleting] = useState<Payment | null>(null);
  const [createTransaction, setCreateTransaction] = useState(true);
  const [busy, setBusy] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(todayISO().slice(0, 7));

  const payments = useAsync(() => api.getPayments(status), [status]);
  const wallet = useAsync(() => api.getWallet(), []);

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      title: '',
      amount: '',
      category: 'Other',
      due_date: todayISO(),
      frequency: 'one_time',
      description: '',
    },
  });

  const allPayments = useMemo(() => payments.data?.items ?? [], [payments.data]);
  const planned = allPayments.filter((p) => p.status === 'planned').sort((a, b) => a.due_date.localeCompare(b.due_date));
  const paid = allPayments.filter((p) => p.status === 'paid').sort((a, b) => (b.paid_at ?? b.due_date).localeCompare(a.paid_at ?? a.due_date));
  const dueSoon = planned.filter((p) => isDueSoon(p.due_date, 7));
  const summary = payments.data?.summary;
  const uncommitted = summary ? formatINR(summary.committed_reserve) : '0.00';
  const walletBalance = wallet.data?.balance ?? '0.00';

  const openAdd = () => {
    setEditing(null);
    form.reset({ title: '', amount: '', category: 'Other', due_date: todayISO(), frequency: 'one_time', description: '' });
    setModalOpen(true);
  };

  const openEdit = (p: Payment) => {
    setEditing(p);
    form.reset({ title: p.title, amount: p.amount, category: p.category, due_date: p.due_date, frequency: p.frequency, description: p.description ?? '' });
    setModalOpen(true);
  };

  const save = form.handleSubmit(async (values) => {
    setBusy(true);
    try {
      const payload = {
        title: values.title,
        amount: values.amount,
        category: values.category,
        due_date: values.due_date,
        frequency: values.frequency as PaymentFrequency,
        description: values.description || undefined,
      };
      if (editing) await api.updatePayment(editing.id, payload);
      else await api.createPayment(payload);
      showToast(editing ? 'Payment updated.' : 'Payment planned.', 'success');
      setModalOpen(false);
      payments.reload();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  });

  const confirmMarkPaid = async () => {
    if (!marking) return;
    setBusy(true);
    try {
      const res = await api.markPaymentPaid(marking.id, createTransaction);
      showToast(
        res.transaction_created
          ? `${marking.title} marked paid. A linked expense was created and the reserve was released.`
          : `${marking.title} marked paid without creating an expense.`,
        'success',
      );
      setMarking(null);
      payments.reload();
      wallet.reload();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await api.deletePayment(deleting.id);
      showToast('Planned payment removed.', 'success');
      setDeleting(null);
      payments.reload();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const year = Number(calendarMonth.slice(0, 4));
  const monthIndex = Number(calendarMonth.slice(5, 7)) - 1;
  const cells = monthGrid(year, monthIndex);
  const shiftMonth = (delta: number) => {
    const d = new Date(year, monthIndex + delta, 1);
    setCalendarMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };
  const paymentsByDate = new Map<string, Payment[]>();
  allPayments.forEach((p) => {
    const list = paymentsByDate.get(p.due_date) ?? [];
    list.push(p);
    paymentsByDate.set(p.due_date, list);
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Payment Planner</h1>
          <p className="mt-1 text-sm text-muted">Plan upcoming commitments so your remaining money stays honest.</p>
        </div>
        <Button size="sm" leftIcon={<Plus className="h-4 w-4" />} onClick={openAdd}>Add payment</Button>
      </div>

      {summary && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Card><p className="text-xs text-muted">Unpaid commitments</p><p className="mt-1.5 text-2xl font-bold tabular text-warning">{formatINR(summary.unpaid_total)}</p><p className="mt-1 text-[11px] text-muted">{summary.count_unpaid} planned</p></Card>
          <Card><p className="text-xs text-muted">Due soon (next 7 days)</p><p className="mt-1.5 text-2xl font-bold tabular text-error">{formatINR(summary.due_soon_total)}</p><p className="mt-1 text-[11px] text-muted">{dueSoon.length} payment{dueSoon.length === 1 ? '' : 's'}</p></Card>
          <Card><p className="text-xs text-muted">Reserved for payments</p><p className="mt-1.5 text-2xl font-bold tabular text-ink">{uncommitted}</p><p className="mt-1 text-[11px] text-muted">Held from available money</p></Card>
          <Card><p className="text-xs text-muted">Uncommitted wallet balance</p><p className="mt-1.5 text-2xl font-bold tabular text-success">{formatINR(subMoney(walletBalance, summary.unpaid_total))}</p><p className="mt-1 text-[11px] text-muted">Wallet balance minus unpaid planned payments</p></Card>
        </div>
      )}

      {dueSoon.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning/40 bg-warning/10 px-5 py-3.5">
          <div className="flex items-center gap-2.5 text-sm">
            <TriangleAlert className="h-5 w-5 shrink-0 text-warning" />
            <span className="text-ink">
              <strong>{dueSoon.length}</strong> payment{dueSoon.length === 1 ? '' : 's'} due within 7 days totaling{' '}
              <strong className="tabular">{formatINR(dueSoon.reduce((s, p) => s + Number(p.amount), 0))}</strong>.
            </span>
          </div>
          <Badge tone="warning">Due soon</Badge>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[1.1fr_0.9fr]">
        <div className="space-y-5">
          <Card
            title="Payment calendar"
            subtitle="Visual due-date grid"
            icon={<CalendarDays className="h-5 w-5" />}
            action={
              <div className="flex items-center gap-1">
                <button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)} className="rounded-lg p-1.5 text-muted hover:bg-white/10 hover:text-ink"><ChevronLeft className="h-4 w-4" /></button>
                <span className="min-w-[110px] text-center text-xs font-semibold text-ink">{formatDate(`${calendarMonth}-01`, { month: 'long', year: 'numeric' })}</span>
                <button type="button" aria-label="Next month" onClick={() => shiftMonth(1)} className="rounded-lg p-1.5 text-muted hover:bg-white/10 hover:text-ink"><ChevronRight className="h-4 w-4" /></button>
              </div>
            }
          >
            <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold uppercase tracking-wider text-muted">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d} className="py-1">{d}</div>)}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {cells.map((date, idx) => {
                const items = date ? paymentsByDate.get(date) ?? [] : [];
                const isToday = date === todayISO();
                return (
                  <div
                    key={date ?? `empty-${idx}`}
                    className={`min-h-[64px] rounded-lg border p-1.5 text-left ${
                      date ? (isToday ? 'border-primary/60 bg-primary/10' : 'border-white/[0.06] bg-surface/50') : 'border-transparent'
                    }`}
                  >
                    {date && (
                      <>
                        <span className={`text-[11px] font-semibold ${isToday ? 'text-primary' : 'text-muted'}`}>{Number(date.slice(8))}</span>
                        <div className="mt-1 space-y-0.5">
                          {items.slice(0, 2).map((p) => (
                            <div
                              key={p.id}
                              title={`${p.title} · ${formatINR(p.amount)} · ${p.status}`}
                              className={`truncate rounded px-1 py-0.5 text-[9px] font-medium ${
                                p.status === 'paid' ? 'bg-success/20 text-success' : 'bg-warning/20 text-warning'
                              }`}
                            >
                              {p.title}
                            </div>
                          ))}
                          {items.length > 2 && <span className="text-[9px] text-muted">+{items.length - 2} more</span>}
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>

          <Card title="Payment history" subtitle="Completed payments">
            {status !== 'all' ? (
              <p className="text-xs text-muted">Switch the filter to “All payments” to view history.</p>
            ) : paid.length === 0 ? (
              <EmptyState title="No paid payments yet" description="Mark a planned payment as paid to see it here." />
            ) : (
              <ul className="divide-y divide-white/[0.06]">
                {paid.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                    <div>
                      <p className="font-medium text-ink">{p.title}</p>
                      <p className="text-[11px] text-muted">Paid {formatDate(p.paid_at ?? p.due_date)} · {p.linked_transaction_id ? 'Linked expense created' : 'No linked expense'}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold tabular text-success">{formatINR(p.amount)}</span>
                      <Badge tone="success">Paid</Badge>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card
          title="Upcoming payments"
          subtitle="Planned commitments"
          icon={<CheckCircle2 className="h-5 w-5" />}
          action={
            <Select
              aria-label="Payment status filter"
              className="py-1.5 text-xs"
              options={[{ value: 'all', label: 'All payments' }, { value: 'planned', label: 'Planned' }, { value: 'paid', label: 'Paid' }]}
              value={status}
              onChange={(e) => setStatus(e.target.value as typeof status)}
            />
          }
        >
          {payments.loading && !payments.data ? <LoadingSpinner /> : payments.error ? <ErrorState message={payments.error} onRetry={payments.reload} /> : planned.length === 0 ? (
            <EmptyState title="Nothing planned" description="Add a payment to reserve money for upcoming bills." action={<Button size="sm" onClick={openAdd}>Add payment</Button>} />
          ) : (
            <ul className="space-y-3">
              {planned.map((p) => (
                <li key={p.id} className="rounded-xl border border-white/[0.06] bg-surface/60 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-ink">{p.title}</p>
                      <p className="mt-0.5 text-[11px] text-muted">{p.category} · Due {formatDate(p.due_date)} · {p.frequency.replace('_', ' ')}</p>
                    </div>
                    <span className="shrink-0 text-sm font-bold tabular text-ink">{formatINR(p.amount)}</span>
                  </div>
                  {p.description && <p className="mt-2 text-xs text-muted">{p.description}</p>}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    {isDueSoon(p.due_date, 7) ? <Badge tone="warning">Due soon</Badge> : <Badge tone="neutral">Planned</Badge>}
                    <div className="flex gap-1.5">
                      <Button size="sm" variant="success" onClick={() => { setMarking(p); setCreateTransaction(true); }}>Mark paid</Button>
                      <Button size="sm" variant="ghost" aria-label={`Edit ${p.title}`} onClick={() => openEdit(p)} leftIcon={<Pencil className="h-3.5 w-3.5" />} />
                      <Button size="sm" variant="ghost" aria-label={`Delete ${p.title}`} onClick={() => setDeleting(p)} className="text-error" leftIcon={<Trash2 className="h-3.5 w-3.5" />} />
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit planned payment' : 'Add planned payment'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" form="payment-form" loading={busy}>{editing ? 'Save changes' : 'Add payment'}</Button>
          </>
        }
      >
        <form id="payment-form" onSubmit={(e: FormEvent) => void save(e)} className="space-y-4">
          <Input label="Title" placeholder="e.g. Electricity bill" error={form.formState.errors.title?.message} {...form.register('title')} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Amount (₹)" placeholder="0.00" inputMode="decimal" error={form.formState.errors.amount?.message} {...form.register('amount')} />
            <Input type="date" label="Due date" error={form.formState.errors.due_date?.message} {...form.register('due_date')} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="Category" options={CATEGORIES.map((c) => ({ value: c, label: c }))} {...form.register('category')} />
            <Select label="Frequency" options={[{ value: 'one_time', label: 'One time' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }]} {...form.register('frequency')} />
          </div>
          <Textarea label="Description (optional)" {...form.register('description')} />
        </form>
      </Modal>

      <Modal
        open={Boolean(marking)}
        onClose={() => setMarking(null)}
        title="Mark payment as paid?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setMarking(null)}>Cancel</Button>
            <Button variant="success" loading={busy} onClick={() => void confirmMarkPaid()}>Confirm payment</Button>
          </>
        }
      >
        <div className="space-y-3 text-sm leading-relaxed text-muted">
          <p>
            <strong className="text-ink">{marking?.title}</strong> ({formatINR(marking?.amount)}) will be marked as paid.
          </p>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-white/10 bg-surface p-3">
            <input
              type="checkbox"
              checked={createTransaction}
              onChange={(e) => setCreateTransaction(e.target.checked)}
              className="mt-0.5 accent-[#0E7490]"
            />
            <span>
              <span className="block text-xs font-semibold text-ink">Create a linked expense transaction</span>
              <span className="mt-0.5 block text-xs text-muted">
                Records this payment in your wallet and spending analytics, and releases the money reserved for it. No real money is moved.
              </span>
            </span>
          </label>
          {!createTransaction && (
            <p className="rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">
              Without a linked expense your budget and spending analytics will not reflect this payment, though the reserve is still released.
            </p>
          )}
        </div>
      </Modal>

      <Modal
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title="Delete planned payment?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)}>Cancel</Button>
            <Button variant="danger" loading={busy} onClick={() => void confirmDelete()}>Delete</Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Remove <strong className="text-ink">{deleting?.title}</strong> ({formatINR(deleting?.amount)}) from your payment planner? Any linked expense already created will remain in your transactions.
        </p>
      </Modal>
    </div>
  );
}
