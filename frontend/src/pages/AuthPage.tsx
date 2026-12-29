import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { ArrowRight, Bot, ShieldCheck, Smartphone, Sparkles, Target, Wallet } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ApiError, getSessionScope } from '../services/api';
import { useToast } from '../contexts/ToastContext';
import { Button } from '../components/Button';
import { Input, Select } from '../components/FormFields';
import { Badge } from '../components/Feedback';
import { Brand } from '../components/AppLayout';
import { KanjoosMascot } from '../components/KanjoosMascot';
import { errorMessage } from '../utils/money';
import type {
  PhoneOtpChallenge,
  PhoneOtpPurpose,
  RecoveryStartResponse,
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
  phone_otp: 'Verified phone OTP',
  totp: 'Authenticator app (TOTP)',
  verified_email: 'Verified email code',
};

function normalizePhoneDigits(raw: string): string {
  return raw.replace(/\D/g, '');
}

function validatePhone(raw: string): string | null {
  const digits = normalizePhoneDigits(raw);
  if (!digits) return 'Enter your phone number';
  if (digits.length < 7 || digits.length > 15) return 'Enter a valid 7–15 digit phone number (E.164 format)';
  return null;
}

/** Normalize pasted national/international numbers without double-prefixing the dial code. */
function preparePhonePayload(raw: string, countryCode: string): { phone_number: string; country_code: string } {
  const trimmed = raw.trim();
  const ccDigits = normalizePhoneDigits(countryCode);
  if (trimmed.startsWith('+') || trimmed.startsWith('00')) {
    return { phone_number: trimmed, country_code: '' };
  }
  let digits = normalizePhoneDigits(trimmed).replace(/^0+/, '');
  if (ccDigits && digits.startsWith(ccDigits) && digits.length - ccDigits.length >= 7) {
    digits = digits.slice(ccDigits.length);
  }
  return { phone_number: digits, country_code: countryCode };
}

function DevOtpHint({ challenge }: { challenge: { mock_provider?: boolean; dev_otp?: string } | null }) {
  if (!challenge?.mock_provider || !challenge.dev_otp) return null;
  return (
    <p
      data-testid="dev-otp-hint"
      className="rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning"
    >
      Local dev only — mock SMS code: <strong className="font-mono">{challenge.dev_otp}</strong>
    </p>
  );
}

const loginSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

const registerSchema = loginSchema.extend({
  name: z.string().min(2, 'Enter your name'),
  password: z
    .string()
    .min(10, 'Password must be at least 10 characters')
    .max(128, 'Password is too long')
    .regex(/[a-z]/, 'Include a lowercase letter')
    .regex(/[A-Z]/, 'Include an uppercase letter')
    .regex(/\d/, 'Include a number'),
});

type LoginValues = z.infer<typeof loginSchema>;
type RegisterValues = z.infer<typeof registerSchema>;

export function AuthPage() {
  const {
    user,
    loading: authLoading,
    sessionScope,
    login,
    register,
    demoLogin,
    demoAccountLogin,
    requestPhoneOtp,
    resendPhoneOtp,
    verifyPhoneOtp,
    startRecovery,
    verifyRecovery,
    startStepUp,
    verifyStepUp,
  } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const nextPath = useMemo(() => {
    if (typeof window === 'undefined') return null;
    const candidate = new URLSearchParams(window.location.search).get('next');
    return candidate && candidate.startsWith('/') && !candidate.startsWith('//') ? candidate : null;
  }, []);

  const [authView, setAuthView] = useState<'phone' | 'email'>('phone');
  const [phonePurpose, setPhonePurpose] = useState<PhoneOtpPurpose>('login');
  const [phoneStep, setPhoneStep] = useState<'number' | 'otp' | 'recovery_email' | 'recovery_code' | 'restricted'>('number');
  const [countryCode, setCountryCode] = useState('+91');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [phoneChallenge, setPhoneChallenge] = useState<PhoneOtpChallenge | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [registrationName, setRegistrationName] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [acceptPrivacy, setAcceptPrivacy] = useState(false);
  const [optionalEmail, setOptionalEmail] = useState('');
  const [recoveryEmailInput, setRecoveryEmailInput] = useState('');
  const [recoveryStart, setRecoveryStart] = useState<RecoveryStartResponse | null>(null);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [stepUpFactor, setStepUpFactor] = useState<StepUpFactor | null>(null);
  const [stepUpChallenge, setStepUpChallenge] = useState<StepUpStartResponse | null>(null);
  const [stepUpCode, setStepUpCode] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [phoneErrorCode, setPhoneErrorCode] = useState<string | null>(null);
  const [demoLoading, setDemoLoading] = useState(false);
  const [qrDemoLoading, setQrDemoLoading] = useState<0 | 1 | null>(null);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [pendingCredentials, setPendingCredentials] = useState<{ email: string; password: string } | null>(null);
  const [mfaCode, setMfaCode] = useState('');

  useEffect(() => {
    if (!authLoading && user && phoneStep !== 'restricted' && sessionScope !== 'recovery_restricted') {
      navigate(nextPath ?? '/dashboard', { replace: true });
    }
  }, [authLoading, user, navigate, phoneStep, sessionScope]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setInterval(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(id);
  }, [cooldown > 0]);

  const loginForm = useForm<LoginValues>({ resolver: zodResolver(loginSchema) });
  const registerForm = useForm<RegisterValues>({ resolver: zodResolver(registerSchema) });

  const resetPhoneFlow = () => {
    setPhoneStep('number');
    setPhoneChallenge(null);
    setOtpCode('');
    setCooldown(0);
    setServerError(null);
    setPhoneErrorCode(null);
  };

  const onSendOtp = async (e: FormEvent) => {
    e.preventDefault();
    const validation = validatePhone(phoneNumber);
    if (validation) {
      setPhoneError(validation);
      return;
    }
    setPhoneError(null);
    setServerError(null);
    setPhoneErrorCode(null);
    setPhoneBusy(true);
    try {
      const challenge = await requestPhoneOtp(
        preparePhonePayload(phoneNumber, countryCode),
        phonePurpose,
      );
      setPhoneChallenge(challenge);
      setCooldown(challenge.resend_after ?? 0);
      setOtpCode('');
      setPhoneStep('otp');
    } catch (err) {
      setServerError(errorMessage(err));
    } finally {
      setPhoneBusy(false);
    }
  };

  const onResendOtp = async () => {
    if (!phoneChallenge || cooldown > 0) return;
    setServerError(null);
    setPhoneErrorCode(null);
    setPhoneBusy(true);
    try {
      const challenge = await resendPhoneOtp(phoneChallenge.challenge_ref);
      setPhoneChallenge(challenge);
      setCooldown(challenge.resend_after ?? 0);
      showToast('A new code has been sent.', 'success');
    } catch (err) {
      setServerError(errorMessage(err));
    } finally {
      setPhoneBusy(false);
    }
  };

  const onVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    if (!phoneChallenge) return;
    setServerError(null);
    const code = otpCode.replace(/\D/g, '');
    if (code.length !== 6) {
      setServerError('Enter the 6-digit code sent to your phone');
      return;
    }
    if (phonePurpose === 'register') {
      if (registrationName.trim().length < 2) {
        setServerError('Enter your full name to create an account');
        return;
      }
      if (!acceptTerms || !acceptPrivacy) {
        setServerError('Please accept the Terms of Service and Privacy Policy');
        return;
      }
    }
    setPhoneBusy(true);
    setPhoneErrorCode(null);
    try {
      await verifyPhoneOtp({
        challenge_ref: phoneChallenge.challenge_ref,
        code,
        ...(phonePurpose === 'register'
          ? {
              name: registrationName.trim(),
              accept_terms: acceptTerms,
              accept_privacy: acceptPrivacy,
              ...(optionalEmail.trim() ? { email: optionalEmail.trim() } : {}),
            }
          : {}),
      });
      if (getSessionScope() === 'recovery_restricted') {
        setPhoneStep('restricted');
        return;
      }
      showToast(phonePurpose === 'register' ? 'Account created. Welcome!' : 'Signed in with your phone.', 'success');
      navigate(nextPath ?? '/dashboard', { replace: true });
    } catch (err) {
      setServerError(errorMessage(err));
      setPhoneErrorCode(err instanceof ApiError ? err.code ?? null : null);
    } finally {
      setPhoneBusy(false);
    }
  };

  /** Switch login/register mode with the same verified phone and a fresh OTP. */
  const switchPhoneMode = async (purpose: PhoneOtpPurpose) => {
    if (validatePhone(phoneNumber)) {
      setPhonePurpose(purpose);
      resetPhoneFlow();
      return;
    }
    setPhonePurpose(purpose);
    setServerError(null);
    setPhoneErrorCode(null);
    setPhoneBusy(true);
    try {
      const challenge = await requestPhoneOtp(
        preparePhonePayload(phoneNumber, countryCode),
        purpose,
      );
      setPhoneChallenge(challenge);
      setCooldown(challenge.resend_after ?? 0);
      setOtpCode('');
      setPhoneStep('otp');
    } catch (err) {
      setServerError(errorMessage(err));
    } finally {
      setPhoneBusy(false);
    }
  };

  const sendRecoveryCode = async (email: string) => {
    setServerError(null);
    setPhoneBusy(true);
    try {
      const response = await startRecovery(email);
      setRecoveryStart(response);
      setRecoveryCode('');
      setCooldown(response.resend_after ?? 0);
      if (response.challenge_ref) setPhoneStep('recovery_code');
    } catch (err) {
      setServerError(errorMessage(err));
    } finally {
      setPhoneBusy(false);
    }
  };

  const onRecoveryStart = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(recoveryEmailInput.trim())) {
      setServerError('Enter a valid email address');
      return;
    }
    await sendRecoveryCode(recoveryEmailInput.trim());
  };

  const onRecoveryVerify = async (e: FormEvent) => {
    e.preventDefault();
    if (!recoveryStart?.challenge_ref) return;
    const code = recoveryCode.replace(/\D/g, '');
    if (code.length !== 6) {
      setServerError('Enter the 6-digit recovery code');
      return;
    }
    setServerError(null);
    setPhoneBusy(true);
    try {
      await verifyRecovery(recoveryStart.challenge_ref, code);
      setPhoneStep('restricted');
    } catch (err) {
      setServerError(errorMessage(err));
    } finally {
      setPhoneBusy(false);
    }
  };

  const onStepUpStart = async (factor: StepUpFactor) => {
    setServerError(null);
    setPhoneBusy(true);
    try {
      const response = await startStepUp(factor);
      setStepUpFactor(factor);
      setStepUpChallenge(response);
      setStepUpCode('');
      setCooldown(response.resend_after ?? 0);
    } catch (err) {
      setServerError(errorMessage(err));
    } finally {
      setPhoneBusy(false);
    }
  };

  const onStepUpVerify = async (e: FormEvent) => {
    e.preventDefault();
    const code = stepUpCode.replace(/\D/g, '');
    if (code.length !== 6) {
      setServerError('Enter the 6-digit verification code');
      return;
    }
    setServerError(null);
    setPhoneBusy(true);
    try {
      await verifyStepUp({
        code,
        ...(stepUpFactor ? { factor: stepUpFactor } : {}),
        ...(stepUpChallenge?.challenge_ref ? { challenge_ref: stepUpChallenge.challenge_ref } : {}),
      });
      showToast('Full access restored.', 'success');
      navigate(nextPath ?? '/dashboard', { replace: true });
    } catch (err) {
      setServerError(errorMessage(err));
    } finally {
      setPhoneBusy(false);
    }
  };

  const onLogin = loginForm.handleSubmit(async (values) => {
    setServerError(null);
    try {
      await login(values.email, values.password);
      showToast('Welcome back!', 'success');
      navigate(nextPath ?? '/dashboard', { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        const detail = err.detail as { code?: string } | null;
        if (detail?.code === 'mfa_required') {
          setMfaRequired(true);
          setPendingCredentials({ email: values.email, password: values.password });
          return;
        }
      }
      setServerError(errorMessage(err));
    }
  });

  const onMfaSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pendingCredentials) return;
    setServerError(null);
    try {
      await login(pendingCredentials.email, pendingCredentials.password, mfaCode.trim());
      setMfaRequired(false);
      setPendingCredentials(null);
      setMfaCode('');
      showToast('Welcome back!', 'success');
      navigate(nextPath ?? '/dashboard', { replace: true });
    } catch (err) {
      setServerError(errorMessage(err));
    }
  };

  const onRegister = registerForm.handleSubmit(async (values) => {
    setServerError(null);
    try {
      await register(values.name, values.email, values.password);
      showToast('Account created. Start tracking your money!', 'success');
      navigate(nextPath ?? '/dashboard', { replace: true });
    } catch (err) {
      setServerError(errorMessage(err));
    }
  });

  const onDemo = async () => {
    setServerError(null);
    setDemoLoading(true);
    try {
      await demoLogin();
      showToast('Fictional demo account loaded.', 'success');
      navigate(nextPath ?? '/dashboard', { replace: true });
    } catch (err) {
      setServerError(errorMessage(err));
    } finally {
      setDemoLoading(false);
    }
  };

  const onQrDemo = async (index: 0 | 1) => {
    setServerError(null);
    setQrDemoLoading(index);
    try {
      await demoAccountLogin(index);
      showToast('Fictional QR demo account loaded (simulated payments).', 'success');
      navigate(nextPath ?? '/dashboard', { replace: true });
    } catch (err) {
      setServerError(errorMessage(err));
    } finally {
      setQrDemoLoading(null);
    }
  };

  return (
    <div className="min-h-screen bg-background px-4 py-8 text-ink md:px-8">
      <div className="mx-auto grid max-w-6xl items-center gap-10 lg:grid-cols-[1fr_460px]">
        {/* Brand column */}
        <div className="space-y-8">
          <Brand />
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-medium text-primary-soft">
              <Sparkles className="h-3.5 w-3.5" /> Save More Money · AI Personal Finance
            </span>
            <h1 className="mt-5 text-4xl font-extrabold leading-tight tracking-tight md:text-5xl">
              Your Money.<br />
              <span className="text-primary">Your Decisions.</span><br />
              Your Future.
            </h1>
            <p className="mt-4 max-w-lg text-base leading-relaxed text-muted">
              KANJOOS POCKET AI brings your wallet, budget, planned payments and savings goals into
              one calm notebook — with Mayura, a multilingual AI assistant that explains your money
              in 11 Indian languages.
            </p>
            <div className="mt-5 hidden lg:block">
              <KanjoosMascot size="lg" mood="celebrate" message="I help you keep more of what you earn." />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              { icon: Wallet, title: 'Tracked wallet & notebook budget', text: 'Know what you have and what is already spoken for.' },
              { icon: ShieldCheck, title: 'Explainable Pocket Strength', text: 'A financial habit score, not a credit score.' },
              { icon: Target, title: 'Goals & payment planner', text: 'Plan commitments without moving real money.' },
              { icon: Bot, title: 'Mayura in 11 languages', text: 'Ask questions in the language you think in.' },
            ].map(({ icon: Icon, title, text }) => (
              <div key={title} className="rounded-xl border border-white/[0.06] bg-card p-4">
                <Icon className="h-5 w-5 text-primary" />
                <p className="mt-2 text-sm font-semibold text-ink">{title}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">{text}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Auth card */}
        <div className="rounded-2xl border border-white/[0.08] bg-card p-6 shadow-card md:p-8">
          {authView === 'phone' ? (
            <div key="phone-view">
              <div className="mb-5 flex items-center gap-2.5">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15 text-primary">
                  <Smartphone className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="text-lg font-bold tracking-tight text-ink">Sign in with your phone</h2>
                  <p className="text-xs text-muted">A one-time code verifies your number — no password needed.</p>
                </div>
              </div>

              <div className="mb-5 flex rounded-xl bg-surface p-1" role="tablist" aria-label="Phone account mode">
                {(['login', 'register'] as const).map((purpose) => (
                  <button
                    key={purpose}
                    type="button"
                    role="tab"
                    aria-selected={phonePurpose === purpose}
                    onClick={() => {
                      setPhonePurpose(purpose);
                      resetPhoneFlow();
                    }}
                    className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${
                      phonePurpose === purpose ? 'bg-primary text-background' : 'text-muted hover:text-ink'
                    }`}
                  >
                    {purpose === 'login' ? 'Log in' : 'Create account'}
                  </button>
                ))}
              </div>

              {serverError && (
                <div className="mb-4 space-y-2">
                  <p role="alert" className="rounded-xl border border-error/40 bg-error/10 px-3 py-2.5 text-xs text-error">
                    {serverError}
                  </p>
                  {phoneErrorCode === 'phone_not_registered' && (
                    <button
                      type="button"
                      disabled={phoneBusy}
                      onClick={() => void switchPhoneMode('register')}
                      className="text-xs font-semibold text-primary hover:underline disabled:opacity-50"
                    >
                      Create account with this number
                    </button>
                  )}
                  {phoneErrorCode === 'phone_already_registered' && (
                    <button
                      type="button"
                      disabled={phoneBusy}
                      onClick={() => void switchPhoneMode('login')}
                      className="text-xs font-semibold text-primary hover:underline disabled:opacity-50"
                    >
                      Log in with this number
                    </button>
                  )}
                </div>
              )}

              {phoneStep === 'number' && (
                <form onSubmit={(e) => void onSendOtp(e)} className="space-y-4" noValidate>
                  <Select
                    label="Country code"
                    options={COUNTRY_OPTIONS}
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value)}
                  />
                  <Input
                    label="Phone number"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    placeholder="98765 43210"
                    value={phoneNumber}
                    onChange={(e) => {
                      setPhoneNumber(e.target.value);
                      if (phoneError) setPhoneError(validatePhone(e.target.value));
                    }}
                    error={phoneError ?? undefined}
                    hint="Enter your mobile number without the country prefix."
                  />
                  <Button type="submit" fullWidth size="lg" loading={phoneBusy} rightIcon={<ArrowRight className="h-4 w-4" />}>
                    Send OTP
                  </Button>
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={() => {
                        setPhoneStep('recovery_email');
                        setServerError(null);
                        setCooldown(recoveryStart?.resend_after ?? 0);
                      }}
                      className="text-xs font-medium text-primary hover:underline"
                    >
                      Can&apos;t access your phone?
                    </button>
                  </div>
                </form>
              )}

              {phoneStep === 'otp' && phoneChallenge && (
                <form onSubmit={(e) => void onVerifyOtp(e)} className="space-y-4" noValidate>
                  <div className="rounded-xl bg-surface/70 px-3.5 py-3 text-xs text-muted">
                    We sent a 6-digit code to <strong className="text-ink">{countryCode} {phoneNumber.trim()}</strong>.
                    <button
                      type="button"
                      onClick={resetPhoneFlow}
                      className="ml-2 font-medium text-primary hover:underline"
                    >
                      Change phone number
                    </button>
                  </div>

                  {phonePurpose === 'register' && (
                    <div className="space-y-3 rounded-xl border border-white/[0.06] bg-surface/40 p-3.5">
                      <p className="text-xs font-semibold text-ink">Finish setting up your account</p>
                      <Input
                        label="Full name"
                        autoComplete="name"
                        placeholder="Your name"
                        value={registrationName}
                        onChange={(e) => setRegistrationName(e.target.value)}
                      />
                      <Input
                        label="Email (optional)"
                        type="email"
                        autoComplete="email"
                        placeholder="you@example.com"
                        value={optionalEmail}
                        onChange={(e) => setOptionalEmail(e.target.value)}
                        hint="Recommended for account recovery if you lose your phone."
                      />
                      <label className="flex items-start gap-2.5 text-xs text-muted">
                        <input
                          type="checkbox"
                          checked={acceptTerms}
                          onChange={(e) => setAcceptTerms(e.target.checked)}
                          className="mt-0.5 h-4 w-4 accent-[#0E7490]"
                        />
                        <span>I agree to the <span className="font-medium text-ink">Terms of Service</span></span>
                      </label>
                      <label className="flex items-start gap-2.5 text-xs text-muted">
                        <input
                          type="checkbox"
                          checked={acceptPrivacy}
                          onChange={(e) => setAcceptPrivacy(e.target.checked)}
                          className="mt-0.5 h-4 w-4 accent-[#0E7490]"
                        />
                        <span>I agree to the <span className="font-medium text-ink">Privacy Policy</span></span>
                      </label>
                    </div>
                  )}

                  <Input
                    label="6-digit verification code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="123456"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  />
                  <DevOtpHint challenge={phoneChallenge} />

                  <Button type="submit" fullWidth size="lg" loading={phoneBusy} disabled={otpCode.replace(/\D/g, '').length !== 6}>
                    Verify &amp; continue <ArrowRight className="h-4 w-4" />
                  </Button>

                  <div className="flex items-center justify-between gap-2 text-xs">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      loading={phoneBusy}
                      disabled={cooldown > 0}
                      onClick={() => void onResendOtp()}
                    >
                      Resend OTP
                    </Button>
                    {cooldown > 0 ? (
                      <span data-testid="resend-countdown" aria-live="polite" className="text-muted">
                        Resend in {cooldown}s
                      </span>
                    ) : (
                      <span className="text-muted">Code expired? Request a new one.</span>
                    )}
                  </div>
                </form>
              )}

              {phoneStep === 'recovery_email' && (
                <form onSubmit={(e) => void onRecoveryStart(e)} className="space-y-4" noValidate>
                  <div>
                    <h3 className="text-sm font-semibold text-ink">Recover with your email</h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      Enter a previously verified recovery email. For privacy, we only send a code to emails linked to an account.
                    </p>
                  </div>
                  <Input
                    label="Recovery email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={recoveryEmailInput}
                    onChange={(e) => setRecoveryEmailInput(e.target.value)}
                  />
                  <Button type="submit" fullWidth size="lg" loading={phoneBusy}>
                    Send recovery code
                  </Button>
                  {recoveryStart && !recoveryStart.challenge_ref && (
                    <p className="rounded-xl bg-surface/70 px-3 py-2.5 text-xs text-muted" role="status">
                      If that email is linked to a verified account, a recovery code is on its way.
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPhoneStep('number');
                      setServerError(null);
                    }}
                    className="block w-full text-center text-xs font-medium text-primary hover:underline"
                  >
                    Back to phone login
                  </button>
                </form>
              )}

              {phoneStep === 'recovery_code' && recoveryStart && (
                <form onSubmit={(e) => void onRecoveryVerify(e)} className="space-y-4" noValidate>
                  <div className="rounded-xl bg-surface/70 px-3.5 py-3 text-xs text-muted">
                    {recoveryStart.masked_email ? (
                      <>Enter the code sent to <strong className="text-ink">{recoveryStart.masked_email}</strong>.</>
                    ) : (
                      <>Enter the 6-digit recovery code sent to your verified email.</>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setPhoneStep('recovery_email');
                        setRecoveryStart(null);
                        setServerError(null);
                      }}
                      className="ml-2 font-medium text-primary hover:underline"
                    >
                      Use a different email
                    </button>
                  </div>
                  <Input
                    label="6-digit recovery code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="123456"
                    value={recoveryCode}
                    onChange={(e) => setRecoveryCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  />
                  <DevOtpHint challenge={recoveryStart} />
                  <Button type="submit" fullWidth size="lg" loading={phoneBusy} disabled={recoveryCode.replace(/\D/g, '').length !== 6}>
                    Verify recovery code <ArrowRight className="h-4 w-4" />
                  </Button>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      loading={phoneBusy}
                      disabled={cooldown > 0}
                      onClick={() => void sendRecoveryCode(recoveryEmailInput.trim())}
                    >
                      Resend code
                    </Button>
                    {cooldown > 0 && (
                      <span data-testid="resend-countdown" aria-live="polite" className="text-muted">
                        Resend in {cooldown}s
                      </span>
                    )}
                  </div>
                </form>
              )}

              {phoneStep === 'restricted' && (
                <div className="space-y-4" data-testid="restricted-session-panel">
                  <div className="rounded-xl border border-warning/40 bg-warning/10 px-3.5 py-3">
                    <Badge tone="warning">Restricted recovery session</Badge>
                    <p className="mt-2 text-xs leading-relaxed text-ink">
                      You can view your data, but financial actions, contact changes and session management are locked
                      until you verify a second factor.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-ink">Verify to unlock full access</p>
                    <div className="grid gap-2">
                      {(Object.keys(STEP_UP_LABELS) as StepUpFactor[]).map((factor) => (
                        <Button
                          key={factor}
                          variant="secondary"
                          size="sm"
                          loading={phoneBusy && stepUpFactor === factor}
                          onClick={() => void onStepUpStart(factor)}
                        >
                          {STEP_UP_LABELS[factor]}
                        </Button>
                      ))}
                    </div>
                  </div>

                  {(stepUpChallenge || stepUpFactor) && (
                    <form onSubmit={(e) => void onStepUpVerify(e)} className="space-y-3 rounded-xl bg-surface/60 p-3.5" noValidate>
                      <p className="text-xs text-muted">
                        Step-up factor: <strong className="text-ink">{stepUpFactor ? STEP_UP_LABELS[stepUpFactor] : 'Second factor'}</strong>
                      </p>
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
                      <DevOtpHint challenge={stepUpChallenge} />
                      <Button type="submit" size="sm" fullWidth loading={phoneBusy} disabled={stepUpCode.replace(/\D/g, '').length !== 6}>
                        Verify &amp; unlock full access
                      </Button>
                    </form>
                  )}

                  <Button
                    variant="ghost"
                    size="sm"
                    fullWidth
                    onClick={() => navigate('/dashboard', { replace: true })}
                  >
                    Continue with limited access
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <div key="email-view">
              <div className="mb-5 flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold tracking-tight text-ink">Email &amp; password</h2>
                  <p className="text-xs text-muted">Legacy sign-in option</p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setAuthView('phone');
                    setServerError(null);
                  }}
                >
                  ← Use phone OTP
                </Button>
              </div>

              <div className="mb-6 flex rounded-xl bg-surface p-1">
                {(['login', 'register'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => {
                      setMode(tab);
                      setServerError(null);
                      setMfaRequired(false);
                    }}
                    className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${
                      mode === tab ? 'bg-primary text-background' : 'text-muted hover:text-ink'
                    }`}
                  >
                    {tab === 'login' ? 'Log in' : 'Create account'}
                  </button>
                ))}
              </div>

              {serverError && (
                <p role="alert" className="mb-4 rounded-xl border border-error/40 bg-error/10 px-3 py-2.5 text-xs text-error">
                  {serverError}
                </p>
              )}

              {mode === 'login' && mfaRequired ? (
                <form onSubmit={(e) => void onMfaSubmit(e)} className="space-y-4">
                  <p className="text-sm text-muted">
                    Enter the 6-digit code from your authenticator app, or an unused recovery code.
                  </p>
                  <Input
                    label="Authenticator or recovery code"
                    type="text"
                    autoComplete="one-time-code"
                    placeholder="123456"
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                  />
                  <Button type="submit" fullWidth size="lg" disabled={mfaCode.trim().length < 6}>
                    Verify and log in <ArrowRight className="h-4 w-4" />
                  </Button>
                  <Button type="button" variant="ghost" size="sm" fullWidth onClick={() => {
                    setMfaRequired(false);
                    setPendingCredentials(null);
                    setMfaCode('');
                  }}>
                    Use a different account
                  </Button>
                </form>
              ) : mode === 'login' ? (
                <form onSubmit={(e) => void onLogin(e)} className="space-y-4">
                  <Input
                    label="Email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    error={loginForm.formState.errors.email?.message}
                    {...loginForm.register('email')}
                  />
                  <Input
                    label="Password"
                    type="password"
                    autoComplete="current-password"
                    placeholder="••••••••"
                    error={loginForm.formState.errors.password?.message}
                    {...loginForm.register('password')}
                  />
                  <Button type="submit" fullWidth size="lg" loading={loginForm.formState.isSubmitting}>
                    Log in <ArrowRight className="h-4 w-4" />
                  </Button>
                </form>
              ) : (
                <form onSubmit={(e) => void onRegister(e)} className="space-y-4">
                  <Input
                    label="Full name"
                    autoComplete="name"
                    placeholder="Your name"
                    error={registerForm.formState.errors.name?.message}
                    {...registerForm.register('name')}
                  />
                  <Input
                    label="Email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    error={registerForm.formState.errors.email?.message}
                    {...registerForm.register('email')}
                  />
                  <Input
                    label="Password"
                    type="password"
                    autoComplete="new-password"
                    placeholder="10+ chars with upper, lower and number"
                    error={registerForm.formState.errors.password?.message}
                    {...registerForm.register('password')}
                  />
                  <Button type="submit" fullWidth size="lg" loading={registerForm.formState.isSubmitting}>
                    Create account <ArrowRight className="h-4 w-4" />
                  </Button>
                </form>
              )}
            </div>
          )}

          {/* Visually secondary legacy option */}
          {authView === 'phone' && (
            <div className="mt-5 flex items-center justify-between gap-3 border-t border-white/10 pt-4">
              <span className="text-[11px] text-muted">Prefer the older option?</span>
              <button
                type="button"
                onClick={() => {
                  setAuthView('email');
                  setServerError(null);
                }}
                className="text-xs font-medium text-muted underline decoration-white/20 underline-offset-4 transition hover:text-ink"
              >
                Email &amp; password
              </button>
            </div>
          )}

          <div className="my-6 flex items-center gap-3">
            <span className="h-px flex-1 bg-white/10" />
            <span className="text-[11px] uppercase tracking-wider text-muted">or try without signing up</span>
            <span className="h-px flex-1 bg-white/10" />
          </div>

          <Button
            variant="outline"
            size="lg"
            fullWidth
            loading={demoLoading}
            leftIcon={<Sparkles className="h-4 w-4" />}
            onClick={() => void onDemo()}
          >
            Explore fictional demo account
          </Button>
          <p className="mt-2.5 text-center text-[11px] leading-relaxed text-muted">
            Uses a clearly labelled fictional student account with sample data. No real money is involved.
          </p>

          <div className="mt-5 space-y-2 border-t border-white/10 pt-5">
            <p className="text-center text-[11px] uppercase tracking-wider text-muted">Try two fictional QR accounts together</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <Button
                variant="ghost"
                size="sm"
                loading={qrDemoLoading === 0}
                disabled={qrDemoLoading !== null}
                onClick={() => void onQrDemo(0)}
              >
                Demo A · sender ₹5000
              </Button>
              <Button
                variant="ghost"
                size="sm"
                loading={qrDemoLoading === 1}
                disabled={qrDemoLoading !== null}
                onClick={() => void onQrDemo(1)}
              >
                Demo B · receiver ₹2000
              </Button>
            </div>
            <p className="text-center text-[11px] text-muted">Simulated virtual balances only — separate from your tracked wallet.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
