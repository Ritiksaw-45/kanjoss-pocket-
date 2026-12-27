import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { ArrowRight, Bot, ShieldCheck, Sparkles, Target, Wallet } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ApiError } from '../services/api';
import { useToast } from '../contexts/ToastContext';
import { Button } from '../components/Button';
import { Input } from '../components/FormFields';
import { Brand } from '../components/AppLayout';
import { errorMessage } from '../utils/money';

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
  const { user, loading: authLoading, login, register, demoLogin, demoAccountLogin } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [serverError, setServerError] = useState<string | null>(null);
  const [demoLoading, setDemoLoading] = useState(false);
  const [qrDemoLoading, setQrDemoLoading] = useState<0 | 1 | null>(null);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [pendingCredentials, setPendingCredentials] = useState<{ email: string; password: string } | null>(null);
  const [mfaCode, setMfaCode] = useState('');

  useEffect(() => {
    if (!authLoading && user) navigate('/dashboard', { replace: true });
  }, [authLoading, user, navigate]);

  const loginForm = useForm<LoginValues>({ resolver: zodResolver(loginSchema) });
  const registerForm = useForm<RegisterValues>({ resolver: zodResolver(registerSchema) });

  const onLogin = loginForm.handleSubmit(async (values) => {
    setServerError(null);
    try {
      await login(values.email, values.password);
      showToast('Welcome back!', 'success');
      navigate('/dashboard', { replace: true });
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
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setServerError(errorMessage(err));
    }
  };

  const onRegister = registerForm.handleSubmit(async (values) => {
    setServerError(null);
    try {
      await register(values.name, values.email, values.password);
      showToast('Account created. Start tracking your money!', 'success');
      navigate('/dashboard', { replace: true });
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
      navigate('/dashboard', { replace: true });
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
      navigate('/dashboard', { replace: true });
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
          <div className="mb-6 flex rounded-xl bg-surface p-1">
            {(['login', 'register'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setMode(tab);
                  setServerError(null);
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
