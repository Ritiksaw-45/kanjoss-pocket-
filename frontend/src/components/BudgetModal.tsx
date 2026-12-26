import { useState, type FormEvent } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { api } from '../services/api';
import type { Budget } from '../types';
import { errorMessage, todayISO } from '../utils/money';
import { CATEGORIES } from '../utils/constants';
import { useToast } from '../contexts/ToastContext';
import { Button } from './Button';
import { Input, Select } from './FormFields';
import { Modal } from './Modal';

const schema = z.object({
  period: z.enum(['monthly', 'weekly']),
  period_start: z.string().min(10, 'Start date is required'),
  total_limit: z.string().regex(/^\d+(\.\d{1,2})?$/, 'Enter a valid amount'),
  limits: z.record(z.string()),
});

type FormValues = z.infer<typeof schema>;

export function BudgetModal({
  open,
  onClose,
  budget,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  budget?: Budget | null;
  onSaved: () => void;
}) {
  const { showToast } = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const existingLimits: Record<string, string> = {};
  budget?.by_category?.forEach((c) => {
    existingLimits[c.category] = c.limit;
  });

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      period: budget?.period ?? 'monthly',
      period_start: budget?.period_start ?? `${todayISO().slice(0, 7)}-01`,
      total_limit: budget?.limit ?? '',
      limits: existingLimits,
    },
  });

  const submit = handleSubmit(async (values) => {
    setSubmitting(true);
    setServerError(null);
    try {
      const category_limits: Record<string, string> = {};
      Object.entries(values.limits).forEach(([cat, amount]) => {
        if (amount && /^\d+(\.\d{1,2})?$/.test(amount)) category_limits[cat] = amount;
      });
      if (budget) {
        await api.updateBudget(budget.id, { period: values.period, period_start: values.period_start, total_limit: values.total_limit, category_limits });
        showToast('Budget updated.', 'success');
      } else {
        await api.createBudget({ period: values.period, period_start: values.period_start, total_limit: values.total_limit, category_limits });
        showToast('Monthly budget created.', 'success');
      }
      onSaved();
      onClose();
    } catch (err) {
      setServerError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={budget ? 'Edit budget' : 'Set a budget'}
      subtitle="Your budget is a plan for how much you intend to spend — it does not move money."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="budget-form" loading={submitting}>{budget ? 'Save changes' : 'Create budget'}</Button>
        </>
      }
    >
      <form id="budget-form" onSubmit={(e: FormEvent) => void submit(e)} className="space-y-4">
        {serverError && <p role="alert" className="rounded-lg bg-error/15 px-3 py-2 text-xs text-error">{serverError}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label="Period"
            options={[{ value: 'monthly', label: 'Monthly' }, { value: 'weekly', label: 'Weekly' }]}
            error={errors.period?.message}
            {...register('period')}
          />
          <Input type="date" label="Period start" error={errors.period_start?.message} {...register('period_start')} />
        </div>
        <Input
          label="Total budget limit (₹)"
          placeholder="10000.00"
          inputMode="decimal"
          error={errors.total_limit?.message}
          {...register('total_limit')}
        />
        <div>
          <p className="mb-2 text-xs font-medium text-muted">Optional category limits (₹)</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {CATEGORIES.map((cat) => (
              <Input key={cat} label={cat} placeholder="0.00" inputMode="decimal" {...register(`limits.${cat}`)} />
            ))}
          </div>
        </div>
      </form>
    </Modal>
  );
}
