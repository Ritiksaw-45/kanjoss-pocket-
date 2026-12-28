import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { KeyRound, LogOut, Mail, Smartphone } from 'lucide-react';
import { ApiError, api } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { errorMessage, formatDateTime } from '../utils/money';
import { Badge, LoadingSpinner } from '../components/Feedback';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Input, Select } from '../components/FormFields';
import type {
  EmailRequestResponse,
  PhoneChangeRequestResponse,
  SecurityOverview,
  StepUpFactor,
  StepUpStartResponse,
} from '../types';

const COUNTRY_OPTIONS = [
  { value: '+91', label: '+91 · India' },
  { value: '+1', label: '+1 · US / Canada' },
  { value: '+44', label: '+44 · United Kingdom' },
  { value: '+971', label: '+971 · UAE' },
  { value: '+61', label: '+61 · Australia' },
];

const STEP_UP_LABELS: Record<StepUpFactor, string> = {
  phone_otp: 'Phone OTP',
  totp: 'Authenticator app',
  verified_email: 'Verified email',
};

function isStepUpRequired(err: unknown): boolean {
  return err instanceof ApiError && err.status === 403 && err.code === 'step_up_required';
}

function DevOtpHint({ challenge }: { challenge: { mock_provider?: boolean; dev_otp?: string } | null }) {
  if (!challenge?.mock_provider || !challenge.dev_otp) return null;
  return (
    <p data-testid="dev-otp-hint" className="rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
      Dev mock OTP: <strong className="font-mono">{challenge.dev_otp}</strong>
    </p>
  );
}

function useCooldown(initial = 0) {
  const [cooldown, setCooldown] = useState(initial);
  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setInterval(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(id);
  }, [cooldown > 0]);
  return [cooldown, setCooldown] as const;
}

export function PhoneSecuritySection({ onSignedOut }: { onSignedOut?: () => void }) {
  const { sessionScope, logoutAll, verifyStepUp, refreshUser } = useAuth();
  const { showToast } = useToast();

  const [overview, setOverview] = useState<SecurityOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [stepUpRequired, setStepUpRequired] = useState(false);
  const [stepUpFactor, setStepUpFactor] = useState<StepUpFactor | null>(null);
  const [stepUpChallenge, setStepUpChallenge] = useState<StepUpStartResponse | null>(null);
  const [stepUpCode, setStepUpCode] = useState('');

  const [phoneEdit, setPhoneEdit] = useState<'closed' | 'request' | 'confirm'>('closed');
  const [newCountryCode, setNewCountryCode] = useState('+91');
  const [newPhoneNumber, setNewPhoneNumber] = useState('');
  const [phoneChange, setPhoneChange] = useState<PhoneChangeRequestResponse | null>(null);
  const [phoneChangeCode, setPhoneChangeCode] = useState('');

  const [emailEdit, setEmailEdit] = useState<'closed' | 'request' | 'confirm'>('closed');
  const [newEmail, setNewEmail] = useState('');
  const [emailChallenge, setEmailChallenge] = useState<EmailRequestResponse | null>(null);
  const [emailCode, setEmailCode] = useState('');

  const [phoneCooldown, setPhoneCooldown] = useCooldown();
  const [emailCooldown, setEmailCooldown] = useCooldown();
  const [stepUpCooldown, setStepUpCooldown] = useCooldown();

  const loadOverview = useCallback(async () => {
    try {
      const data = await api.securityOverview();
      setOverview(data);
      setStepUpRequired(Boolean(data.step_up_required));
      setLoadError(null);
      await refreshUser().catch(() => {});
    } catch (err) {
      if (isStepUpRequired(err)) {
        setStepUpRequired(true);
        setLoadError(null);
      } else {
        setLoadError(errorMessage(err));
      }
    } finally {
      setLoading(false);
    }
  }, [refreshUser]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleError = (err: unknown) => {
    if (isStepUpRequired(err)) {
      setStepUpRequired(true);
      showToast('Verify a second factor to make this change.', 'error');
    } else {
      showToast(errorMessage(err), 'error');
    }
  };

  const startStepUp = async (factor: StepUpFactor) => {
    setBusy(true);
    try {
      const response = await api.recoveryStepUp({ factor });
      setStepUpFactor(factor);
      setStepUpChallenge(response);
      setStepUpCode('');
      setStepUpCooldown(response.resend_after ?? 0);
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const submitStepUp = async (e: FormEvent) => {
    e.preventDefault();
    if (stepUpCode.replace(/\D/g, '').length !== 6) return;
    setBusy(true);
    try {
      await verifyStepUp({
        code: stepUpCode.replace(/\D/g, ''),
        ...(stepUpFactor ? { factor: stepUpFactor } : {}),
        ...(stepUpChallenge?.challenge_ref ? { challenge_ref: stepUpChallenge.challenge_ref } : {}),
      });
      setStepUpRequired(false);
      setStepUpFactor(null);
      setStepUpChallenge(null);
      setStepUpCode('');
      showToast('Full access restored.', 'success');
      await loadOverview();
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const requestPhoneChange = async (e?: FormEvent) => {
    e?.preventDefault();
    const digits = newPhoneNumber.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) {
      showToast('Enter a valid 7–15 digit phone number.', 'error');
      return;
    }
    setBusy(true);
    try {
      const response = await api.phoneChangeRequest({
        phone_number: digits,
        country_code: newCountryCode,
      });
      setPhoneChange(response);
      setPhoneChangeCode('');
      setPhoneCooldown(response.resend_after ?? 0);
      setPhoneEdit('confirm');
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const confirmPhoneChange = async (e: FormEvent) => {
    e.preventDefault();
    if (!phoneChange || phoneChangeCode.replace(/\D/g, '').length !== 6) return;
    setBusy(true);
    try {
      const response = await api.phoneChangeConfirm({
        challenge_ref: phoneChange.challenge_ref,
        code: phoneChangeCode.replace(/\D/g, ''),
      });
      setPhoneEdit('closed');
      setPhoneChange(null);
      setPhoneChangeCode('');
      showToast(
        `Phone updated to ${response.phone.masked}; ${response.revoked_sessions} other session(s) signed out.`,
        'success',
      );
      await loadOverview();
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const requestEmailAdd = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(newEmail.trim())) {
      showToast('Enter a valid email address.', 'error');
      return;
    }
    setBusy(true);
    try {
      const response = await api.emailRequest({ email: newEmail.trim() });
      setEmailChallenge(response);
      setEmailCode('');
      setEmailCooldown(response.resend_after ?? 0);
      setEmailEdit('confirm');
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const confirmEmailAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!emailChallenge || emailCode.replace(/\D/g, '').length !== 6) return;
    setBusy(true);
    try {
      await api.emailVerify({
        challenge_ref: emailChallenge.challenge_ref,
        code: emailCode.replace(/\D/g, ''),
      });
      setEmailEdit('closed');
      setEmailChallenge(null);
      setEmailCode('');
      showToast('Recovery email verified.', 'success');
      await loadOverview();
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const removeEmail = async () => {
    const id = overview?.email?.id ?? overview?.email?.email_id;
    if (id === undefined || id === null) return;
    setBusy(true);
    try {
      await api.removeEmail(id);
      showToast('Recovery email removed.', 'success');
      await loadOverview();
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const revokeSession = async (jti: string) => {
    setBusy(true);
    try {
      await api.revokeSession(jti);
      showToast('Session revoked.', 'success');
      await loadOverview();
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const doLogoutAll = async () => {
    setBusy(true);
    try {
      const revoked = await logoutAll();
      showToast(`Signed out of all ${revoked} session(s).`, 'success');
      onSignedOut?.();
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const restricted = stepUpRequired || sessionScope === 'recovery_restricted' || Boolean(overview?.step_up_required);
  const emailId = overview?.email?.id ?? overview?.email?.email_id;

  return (
    <div className="space-y-5" data-testid="phone-security-section">
      {restricted && (
        <div
          role="status"
          data-testid="restricted-banner"
          className="rounded-2xl border border-warning/40 bg-warning/10 p-4"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="warning">Restricted session</Badge>
            <span className="text-xs text-ink">Verify a second factor before changing contacts or managing sessions.</span>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {(Object.keys(STEP_UP_LABELS) as StepUpFactor[]).map((factor) => (
              <Button
                key={factor}
                variant="secondary"
                size="sm"
                loading={busy && stepUpFactor === factor}
                onClick={() => void startStepUp(factor)}
              >
                {STEP_UP_LABELS[factor]}
              </Button>
            ))}
          </div>
          {(stepUpFactor || stepUpChallenge) && (
            <form onSubmit={(e) => void submitStepUp(e)} className="mt-3 flex flex-wrap items-end gap-2" noValidate>
              <Input
                label="6-digit step-up code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="123456"
                value={stepUpCode}
                onChange={(e) => setStepUpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
              <Button type="submit" size="sm" loading={busy} disabled={stepUpCode.replace(/\D/g, '').length !== 6}>
                Verify &amp; unlock
              </Button>
              <DevOtpHint challenge={stepUpChallenge} />
              {stepUpCooldown > 0 && (
                <span data-testid="resend-countdown" className="text-xs text-muted">Resend in {stepUpCooldown}s</span>
              )}
            </form>
          )}
        </div>
      )}

      {loading && !overview ? <LoadingSpinner label="Loading phone & email security…" /> : loadError && !overview ? (
        <Card title="Phone & Email Security">
          <p role="alert" className="text-sm text-error">{loadError}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => void loadOverview()}>Try again</Button>
        </Card>
      ) : overview ? (
        <Card
          title="Phone & Email Security"
          subtitle="Verified contact methods, recovery options and active sessions"
          icon={<ShieldIcon />}
        >
          <div className="space-y-6">
            {/* Verified contact methods */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl bg-surface/60 p-4">
                <div className="flex items-center gap-2">
                  <Smartphone className="h-4 w-4 text-primary" />
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted">Phone</p>
                </div>
                <p className="mt-2 text-sm font-semibold text-ink">{overview.phone?.masked ?? 'Not added'}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Badge tone={overview.phone?.verified ? 'success' : 'warning'}>
                    {overview.phone?.verified ? 'Verified' : 'Unverified'}
                  </Badge>
                  {overview.phone?.country_code && <span className="text-xs text-muted">{overview.phone.country_code}</span>}
                </div>
              </div>

              <div className="rounded-xl bg-surface/60 p-4">
                <div className="flex items-center gap-2">
                  <Mail className="h-4 w-4 text-primary" />
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted">Recovery email</p>
                </div>
                <p className="mt-2 text-sm font-semibold text-ink">{overview.email?.masked ?? 'Not added'}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Badge tone={overview.email?.verified ? 'success' : 'warning'}>
                    {overview.email?.verified ? 'Verified' : 'Unverified'}
                  </Badge>
                  {emailId !== undefined && emailId !== null && restricted ? (
                    <span className="text-[11px] text-muted">Unlock full access to remove</span>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <span>Primary sign-in method:</span>
              <Badge tone="primary">
                {overview.primary_method === 'phone_otp' ? 'Phone OTP' : overview.primary_method === 'password' ? 'Password' : overview.primary_method}
              </Badge>
              <span className="ml-2">Recovery methods:</span>
              {overview.recovery_methods.length ? (
                overview.recovery_methods.map((method) => <Badge key={method} tone="neutral">{method}</Badge>)
              ) : (
                <span className="text-muted">None configured</span>
              )}
            </div>

            {overview.alerts.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted">Security alerts</p>
                {overview.alerts.map((alert) => (
                  <div key={alert.id} className="rounded-xl border border-warning/30 bg-warning/10 px-3 py-2.5 text-xs text-ink">
                    <Badge tone={alert.severity === 'high' ? 'error' : 'warning'}>{alert.alert_type}</Badge>
                    <span className="ml-2">{alert.message}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Contact changes */}
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted">Recent contact changes</p>
              {overview.recent_contact_changes.length ? (
                <ul className="divide-y divide-white/[0.06] rounded-xl bg-surface/40">
                  {overview.recent_contact_changes.map((change) => (
                    <li key={change.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                      <span className="font-medium text-ink">{change.kind}</span>
                      <span className="flex items-center gap-2 text-muted">
                        <Badge tone={change.status === 'completed' || change.status === 'verified' ? 'success' : 'neutral'}>{change.status}</Badge>
                        {formatDateTime(change.created_at)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted">No recent contact changes.</p>
              )}
            </div>

            {/* Recent auth events */}
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted">Recent sign-in events</p>
              {overview.recent_events.length ? (
                <ul className="divide-y divide-white/[0.06] rounded-xl bg-surface/40">
                  {overview.recent_events.map((event) => (
                    <li key={event.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                      <span className="font-medium text-ink">{event.event_type}</span>
                      <span className="flex items-center gap-2 text-muted">
                        <Badge tone={event.outcome === 'success' ? 'success' : 'warning'}>{event.outcome}</Badge>
                        {formatDateTime(event.created_at)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted">No recent sign-in events.</p>
              )}
            </div>

            {/* Active sessions */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted">
                  Active sessions ({overview.sessions.length})
                </p>
                <Button
                  variant="danger"
                  size="sm"
                  loading={busy}
                  disabled={restricted}
                  leftIcon={<LogOut className="h-3.5 w-3.5" />}
                  onClick={() => void doLogoutAll()}
                >
                  Log out all sessions
                </Button>
              </div>
              <ul className="divide-y divide-white/[0.06] rounded-xl bg-surface/40">
                {overview.sessions.map((session) => (
                  <li key={session.jti} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 text-xs">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-ink">{session.device_label || 'Unknown device'}</span>
                        {session.current && <Badge tone="primary">This device</Badge>}
                        {session.session_scope === 'recovery_restricted' && <Badge tone="warning">Limited</Badge>}
                      </div>
                      <p className="mt-1 text-[11px] text-muted">
                        Started {formatDateTime(session.created_at)} · Expires {formatDateTime(session.expires_at)}
                      </p>
                    </div>
                    {!session.current && (
                      <Button
                        variant="ghost"
                        size="sm"
                        loading={busy}
                        disabled={restricted}
                        onClick={() => void revokeSession(session.jti)}
                      >
                        Revoke
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </div>

            {/* Phone change (step-up gated) */}
            <div className="border-t border-white/[0.06] pt-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-ink">Change phone number</p>
                  <p className="text-xs text-muted">Requires a recent step-up verification; other sessions are signed out.</p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={restricted}
                  onClick={() => {
                    setPhoneEdit(phoneEdit === 'closed' ? 'request' : 'closed');
                    setPhoneChange(null);
                  }}
                >
                  {phoneEdit === 'closed' ? 'Change phone' : 'Cancel'}
                </Button>
              </div>

              {phoneEdit !== 'closed' && (
                <div className="mt-3 rounded-xl bg-surface/60 p-3.5">
                  {phoneEdit === 'request' ? (
                    <form onSubmit={(e) => void requestPhoneChange(e)} className="space-y-3" noValidate>
                      <Select
                        label="Country code"
                        options={COUNTRY_OPTIONS}
                        value={newCountryCode}
                        onChange={(e) => setNewCountryCode(e.target.value)}
                      />
                      <Input
                        label="New phone number"
                        type="tel"
                        inputMode="numeric"
                        placeholder="98765 43210"
                        value={newPhoneNumber}
                        onChange={(e) => setNewPhoneNumber(e.target.value)}
                      />
                      <Button type="submit" size="sm" loading={busy}>Send verification code</Button>
                    </form>
                  ) : phoneChange ? (
                    <form onSubmit={(e) => void confirmPhoneChange(e)} className="space-y-3" noValidate>
                      <p className="text-xs text-muted">
                        Enter the 6-digit code sent to <strong className="text-ink">{phoneChange.new_phone_masked}</strong>.
                        {phoneChange.waiting_until && ` Existing phone remains active until ${formatDateTime(phoneChange.waiting_until)}.`}
                      </p>
                      <Input
                        label="New phone verification code"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        placeholder="123456"
                        value={phoneChangeCode}
                        onChange={(e) => setPhoneChangeCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      />
                      <DevOtpHint challenge={phoneChange} />
                      <div className="flex flex-wrap items-center gap-3">
                        <Button type="submit" size="sm" loading={busy} disabled={phoneChangeCode.replace(/\D/g, '').length !== 6}>
                          Confirm new phone
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          loading={busy}
                          disabled={phoneCooldown > 0}
                          onClick={() => void requestPhoneChange()}
                        >
                          Resend code
                        </Button>
                        {phoneCooldown > 0 && (
                          <span data-testid="resend-countdown" className="text-xs text-muted">Resend in {phoneCooldown}s</span>
                        )}
                      </div>
                    </form>
                  ) : null}
                </div>
              )}
            </div>

            {/* Optional recovery email */}
            <div className="border-t border-white/[0.06] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-ink">Optional recovery email</p>
                  <p className="text-xs text-muted">Used only for account recovery when you cannot access your phone.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={restricted}
                    onClick={() => {
                      setEmailEdit(emailEdit === 'closed' ? 'request' : 'closed');
                      setEmailChallenge(null);
                    }}
                  >
                    {emailEdit === 'closed' ? (overview.email ? 'Change email' : 'Add email') : 'Cancel'}
                  </Button>
                  {emailId !== undefined && emailId !== null && (
                    <Button variant="ghost" size="sm" loading={busy} disabled={restricted} onClick={() => void removeEmail()}>
                      Remove email
                    </Button>
                  )}
                </div>
              </div>

              {emailEdit !== 'closed' && (
                <div className="mt-3 rounded-xl bg-surface/60 p-3.5">
                  {emailEdit === 'request' ? (
                    <form onSubmit={(e) => void requestEmailAdd(e)} className="space-y-3" noValidate>
                      <Input
                        label="Email address"
                        type="email"
                        autoComplete="email"
                        placeholder="you@example.com"
                        value={newEmail}
                        onChange={(e) => setNewEmail(e.target.value)}
                      />
                      <Button type="submit" size="sm" loading={busy}>Send verification code</Button>
                    </form>
                  ) : emailChallenge ? (
                    <form onSubmit={(e) => void confirmEmailAdd(e)} className="space-y-3" noValidate>
                      <p className="text-xs text-muted">
                        Enter the 6-digit code sent to <strong className="text-ink">{emailChallenge.masked_email}</strong>.
                      </p>
                      <Input
                        label="Email verification code"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        placeholder="123456"
                        value={emailCode}
                        onChange={(e) => setEmailCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      />
                      <DevOtpHint challenge={emailChallenge} />
                      <div className="flex flex-wrap items-center gap-3">
                        <Button type="submit" size="sm" loading={busy} disabled={emailCode.replace(/\D/g, '').length !== 6}>
                          Verify email
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          loading={busy}
                          disabled={emailCooldown > 0}
                          onClick={() => void requestEmailAdd()}
                        >
                          Resend code
                        </Button>
                        {emailCooldown > 0 && (
                          <span data-testid="resend-countdown" className="text-xs text-muted">Resend in {emailCooldown}s</span>
                        )}
                      </div>
                    </form>
                  ) : null}
                </div>
              )}
            </div>
          </div>
        </Card>
      ) : null}
    </div>
  );
}

function ShieldIcon() {
  return <KeyRound className="h-4 w-4" />;
}
