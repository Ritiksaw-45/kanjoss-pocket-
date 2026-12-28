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
import { PhoneSecuritySection } from './PhoneSecuritySection';

const settingsSchema = z.object({
  starting_balance: z.string().regex(/^\d+(\.\d{1,2})?$/, 'Enter a valid amount'),
});

type SettingsValues = z.infer<typeof settingsSchema>;

export function SettingsPage() {
  const { user, logout, resetDemo, deleteAccount, changePassword } = useAuth();
  const { language } = useLanguage();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const settings = useAsync<Settings>(() => api.getSettings(), []);
  const [prefs, setPrefs] = useState<Omit<Settings, 'starting_balance' | 'language'> | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [mfaStatus, setMfaStatus] = useState<{ enabled: boolean; pending_setup: boolean } | null>(null);
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauth_uri: string; recovery_codes: string[] } | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaDisablePassword, setMfaDisablePassword] = useState('');

  useEffect(() => {
    if (user?.is_demo) return;
    api.mfaStatus().then(setMfaStatus).catch(() => setMfaStatus(null));
  }, [user?.is_demo]);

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

  const doChangePassword = async () => {
    setBusy(true);
    try {
      const revoked = await changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      showToast(`Password updated; ${revoked} other session(s) signed out.`, 'success');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const doStartMfa = async () => {
    setBusy(true);
    try {
      setMfaSetup(await api.mfaSetup());
      setMfaCode('');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const doEnableMfa = async () => {
    setBusy(true);
    try {
      await api.mfaEnable(mfaCode.trim());
      setMfaStatus({ enabled: true, pending_setup: false });
      setMfaSetup(null);
      setMfaCode('');
      showToast('Two-factor authentication enabled.', 'success');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const doDisableMfa = async () => {
    setBusy(true);
    try {
      await api.mfaDisable({ password: mfaDisablePassword, code: mfaCode.trim() });
      setMfaStatus({ enabled: false, pending_setup: false });
      setMfaDisablePassword('');
      setMfaCode('');
      showToast('Two-factor authentication disabled.', 'success');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Settings</h1>
        <p className="mt-1 text-sm text-muted">Language, notifications, wallet starting point and account controls.</p>
      </div>

      <PhoneSecuritySection onSignedOut={() => navigate('/login', { replace: true })} />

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

          {!user?.is_demo && (
            <Card title="Password & two-factor auth" subtitle="Revocable sessions, optional TOTP authenticator">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={mfaStatus?.enabled ? 'success' : 'warning'}>
                    {mfaStatus?.enabled ? 'MFA enabled' : 'MFA disabled'}
                  </Badge>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    label="Current password"
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                  />
                  <Input
                    label="New password"
                    type="password"
                    autoComplete="new-password"
                    placeholder="10+ chars, upper/lower/number"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                </div>
                <Button
                  size="sm"
                  loading={busy}
                  disabled={currentPassword.length === 0 || newPassword.length < 10}
                  onClick={() => void doChangePassword()}
                >
                  Change password & sign out other sessions
                </Button>

                {!mfaStatus?.enabled && !mfaSetup && (
                  <Button variant="secondary" size="sm" loading={busy} onClick={() => void doStartMfa()}>
                    Set up authenticator app (TOTP)
                  </Button>
                )}

                {mfaSetup && (
                  <div className="space-y-2 rounded-xl bg-surface/70 p-3 text-xs">
                    <p className="font-semibold text-ink">1. Add this secret to your authenticator app</p>
                    <code className="block break-all text-primary">{mfaSetup.secret}</code>
                    <p className="font-semibold text-ink">2. Save these one-time recovery codes offline</p>
                    <code className="block break-all text-ink">{mfaSetup.recovery_codes.join('  ')}</code>
                    <Input
                      label="3. Enter the 6-digit code to confirm"
                      value={mfaCode}
                      onChange={(e) => setMfaCode(e.target.value)}
                      placeholder="123456"
                    />
                    <Button size="sm" loading={busy} disabled={mfaCode.trim().length < 6} onClick={() => void doEnableMfa()}>
                      Enable MFA
                    </Button>
                  </div>
                )}

                {mfaStatus?.enabled && (
                  <div className="flex flex-wrap items-end gap-2">
                    <Input
                      label="Password"
                      type="password"
                      autoComplete="current-password"
                      value={mfaDisablePassword}
                      onChange={(e) => setMfaDisablePassword(e.target.value)}
                    />
                    <Input
                      label="Authenticator / recovery code"
                      value={mfaCode}
                      onChange={(e) => setMfaCode(e.target.value)}
                      placeholder="123456"
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      loading={busy}
                      disabled={!mfaDisablePassword || mfaCode.trim().length < 6}
                      onClick={() => void doDisableMfa()}
                    >
                      Disable MFA
                    </Button>
                  </div>
                )}
              </div>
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
