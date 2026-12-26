import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Download, LogOut, RotateCcw, Trash2 } from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useToast } from '../contexts/ToastContext';
import { useAsync } from '../hooks/useAsync';
import type { Settings } from '../types';
import { errorMessage } from '../utils/money';
import { Badge, ErrorState, LoadingSpinner } from '../components/Feedback';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Input } from '../components/FormFields';
import { LanguageSelector } from '../components/LanguageSelector';
import { Modal } from '../components/Modal';

const settingsSchema = z.object({
  starting_balance: z.string().regex(/^\d+(\.\d{1,2})?$/, 'Enter a valid amount'),
});

type SettingsValues = z.infer<typeof settingsSchema>;

export function SettingsPage() {
  const { user, logout, resetDemo, deleteAccount } = useAuth();
  const { language } = useLanguage();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const settings = useAsync<Settings>(() => api.getSettings(), []);
  const [prefs, setPrefs] = useState<Omit<Settings, 'starting_balance' | 'language'> | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [password, setPassword] = useState('');

  const form = useForm<SettingsValues>({
    resolver: zodResolver(settingsSchema),
    defaultValues: { starting_balance: '0.00' },
  });

  useEffect(() => {
    if (!settings.data) return;
    form.setValue('starting_balance', settings.data.starting_balance);
    setPrefs({
      email_notifications: settings.data.email_notifications,
      payment_reminders: settings.data.payment_reminders,
      budget_alerts: settings.data.budget_alerts,
      monthly_summary: settings.data.monthly_summary,
    });
  }, [settings.data, form]);

  const saveStarting = form.handleSubmit(async (values) => {
    setBusy(true);
    try {
      await api.updateSettings({ starting_balance: values.starting_balance });
      showToast('Starting balance saved.', 'success');
      settings.reload();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  });

  const togglePref = async (key: keyof NonNullable<typeof prefs>) => {
    if (!prefs) return;
    const next = { ...prefs, [key]: !prefs[key] };
    setPrefs(next);
    try {
      await api.updateSettings(next);
      showToast('Notification preference saved.', 'success');
    } catch (err) {
      setPrefs(prefs);
      showToast(errorMessage(err), 'error');
    }
  };

  const exportData = async (format: 'csv' | 'json') => {
    try {
      await api.downloadExport(format);
      showToast(`${format.toUpperCase()} export downloaded.`, 'success');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  };

  const doResetDemo = async () => {
    setBusy(true);
    try {
      const msg = await resetDemo();
      showToast(msg, 'success');
      settings.reload();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const doDelete = async () => {
    setBusy(true);
    try {
      await deleteAccount(password);
      showToast('Account deleted.', 'success');
      navigate('/login', { replace: true });
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
      setDeleteOpen(false);
      setPassword('');
    }
  };

  const doLogout = async () => {
    await logout();
    showToast('Signed out.', 'success');
    navigate('/login', { replace: true });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Settings</h1>
        <p className="mt-1 text-sm text-muted">Language, notifications, wallet starting point and account controls.</p>
      </div>

      {settings.loading && !settings.data ? <LoadingSpinner /> : settings.error && !settings.data ? (
        <ErrorState message={settings.error} onRetry={settings.reload} />
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card title="Language & Mayura" subtitle="Your preference is saved locally and to your account">
            <div className="flex flex-wrap items-center gap-3">
              <LanguageSelector />
              {user?.is_demo && <Badge tone="warning">Demo account</Badge>}
            </div>
            <p className="mt-3 text-xs leading-relaxed text-muted">
              Active language: <strong className="text-ink">{language}</strong>. Mayura answers and translations follow this choice.
            </p>
          </Card>

          <Card title="Starting balance" subtitle="Opening tracked amount for your wallet notebook">
            <form onSubmit={(e: FormEvent) => void saveStarting(e)} className="space-y-3">
              <Input
                label="Starting balance (₹)"
                placeholder="0.00"
                inputMode="decimal"
                error={form.formState.errors.starting_balance?.message}
                {...form.register('starting_balance')}
              />
              <Button type="submit" size="sm" loading={busy}>Save starting balance</Button>
            </form>
          </Card>

          <Card title="Notification preferences" subtitle="Saved to your account settings">
            {prefs ? (
              <div className="space-y-3">
                {([
                  ['email_notifications', 'Email notifications'],
                  ['payment_reminders', 'Payment reminders'],
                  ['budget_alerts', 'Budget alerts'],
                  ['monthly_summary', 'Monthly summary'],
                ] as const).map(([key, label]) => (
                  <label key={key} className="flex cursor-pointer items-center justify-between gap-3 rounded-xl bg-surface/60 px-4 py-3">
                    <span className="text-sm text-ink">{label}</span>
                    <input
                      type="checkbox"
                      checked={prefs[key]}
                      onChange={() => void togglePref(key)}
                      aria-label={label}
                      className="h-4 w-4 accent-[#FF8737]"
                    />
                  </label>
                ))}
              </div>
            ) : <p className="text-xs text-muted">Preferences could not be loaded.</p>}
          </Card>

          <Card title="Data export" subtitle="Download your notebook records">
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" leftIcon={<Download className="h-4 w-4" />} onClick={() => void exportData('csv')}>Export CSV</Button>
              <Button variant="secondary" size="sm" leftIcon={<Download className="h-4 w-4" />} onClick={() => void exportData('json')}>Export JSON</Button>
            </div>
            <p className="mt-3 text-xs text-muted">Exports require your active session and include your transactions and related records.</p>
          </Card>

          {user?.is_demo && (
            <Card title="Fictional demo data" subtitle="Reset the sample student account">
              <Badge tone="warning" className="mb-3">FICTIONAL SAMPLE STUDENT ACCOUNT</Badge>
              <p className="mb-3 text-xs leading-relaxed text-muted">
                Restores the original fictional sample wallet, transactions, budget, payments and goals.
              </p>
              <Button variant="outline" size="sm" loading={busy} leftIcon={<RotateCcw className="h-4 w-4" />} onClick={() => void doResetDemo()}>
                Reset demo data
              </Button>
            </Card>
          )}

          <Card title="Account & session" subtitle="Sign out or permanently delete your account">
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" leftIcon={<LogOut className="h-4 w-4" />} onClick={() => void doLogout()}>Log out</Button>
              <Button variant="danger" size="sm" leftIcon={<Trash2 className="h-4 w-4" />} onClick={() => setDeleteOpen(true)}>Delete account</Button>
            </div>
            <p className="mt-3 text-xs text-muted">Deletion requires your password and cannot be undone.</p>
          </Card>
        </div>
      )}

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete your account?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteOpen(false)}>Cancel</Button>
            <Button variant="danger" loading={busy} disabled={!password} onClick={() => void doDelete()}>Permanently delete</Button>
          </>
        }
      >
        <p className="mb-4 text-sm leading-relaxed text-muted">
          This permanently removes your account and all tracked notebook data. Enter your password to confirm.
        </p>
        <Input
          type="password"
          label="Password"
          autoComplete="current-password"
          placeholder="Your password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Modal>
    </div>
  );
}
