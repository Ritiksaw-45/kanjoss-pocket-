import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthPage } from './AuthPage';
import { AuthProvider } from '../contexts/AuthContext';
import { LanguageProvider } from '../contexts/LanguageContext';
import { ToastProvider } from '../contexts/ToastContext';

const demoUser = {
  id: 1,
  public_id: 'public-uuid-1',
  name: 'Demo Student',
  phone_masked: '+91******3210',
  phone_verified: true,
  email_masked: 'd***@pocket.local',
  email_verified: true,
  is_demo: true,
  created_at: '2026-12-01T00:00:00Z',
  primary_method: 'phone_otp' as const,
};

const phoneUser = { ...demoUser, is_demo: false, name: 'Asha' };

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Handler = (init?: RequestInit) => Response | Promise<Response>;

function makeFetchMock(overrides: Record<string, Handler>, meUser = phoneUser) {
  let meCalls = 0;
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    for (const [suffix, handler] of Object.entries(overrides)) {
      if (url.endsWith(suffix)) return handler(init);
    }
    if (url.endsWith('/api/auth/me')) {
      meCalls += 1;
      // First call is AuthProvider bootstrap on the /login screen (unauthenticated).
      return meCalls === 1 ? jsonResponse({ detail: 'Not authenticated' }, 401) : jsonResponse(meUser);
    }
    if (url.endsWith('/api/auth/refresh')) return jsonResponse({ detail: 'Refresh expired' }, 401);
    return jsonResponse({});
  });
}

const authResponse = (user = phoneUser, session_scope: 'full' | 'recovery_restricted' = 'full') =>
  jsonResponse({
    access_token: 'response-access-token',
    csrf_token: 'csrf-response',
    token_type: 'bearer',
    session_scope,
    user,
  });

function renderAuth() {
  return render(
    <AuthProvider>
      <LanguageProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={['/login']}>
            <Routes>
              <Route path="/login" element={<AuthPage />} />
              <Route path="/dashboard" element={<div>DASHBOARD HOME</div>} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </LanguageProvider>
    </AuthProvider>,
  );
}

function callsTo(fetchMock: ReturnType<typeof makeFetchMock>, suffix: string) {
  return fetchMock.mock.calls.filter(([url]) => String(url).endsWith(suffix));
}

/** The email view has both a "Log in" tab and a "Log in" submit button. */
function legacyLoginButton() {
  const buttons = screen.getAllByRole('button', { name: /^log in/i });
  return buttons[buttons.length - 1];
}

describe('AuthPage (phone-first)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    document.cookie = 'kanjoos_csrf=csrf-test; path=/';
  });

  afterEach(() => {
    document.cookie = 'kanjoos_csrf=; path=/; max-age=0';
  });

  it('defaults to phone OTP login with country selector, dev mock hint, cooldown and cookie session', async () => {
    const fetchMock = makeFetchMock({
      '/api/auth/phone/request-otp': () =>
        jsonResponse({
          challenge_ref: 'ch-1',
          expires_in: 300,
          resend_after: 30,
          delivery: 'mock',
          mock_provider: true,
          dev_otp: '482910',
        }),
      '/api/auth/phone/verify': () => authResponse(),
    });
    vi.stubGlobal('fetch', fetchMock);

    renderAuth();
    expect(screen.getByText('Sign in with your phone')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send otp/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/country code/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /email & password/i })).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/phone number/i), '98765 43210');
    await userEvent.click(screen.getByRole('button', { name: /send otp/i }));

    const requestCall = callsTo(fetchMock, '/api/auth/phone/request-otp')[0];
    expect(requestCall).toBeDefined();
    expect(requestCall?.[1]?.credentials).toBe('include');
    expect((requestCall?.[1]?.headers as Headers).get('X-CSRF-Token')).toBe('csrf-test');
    expect(JSON.parse(String(requestCall?.[1]?.body))).toEqual({
      phone_number: '9876543210',
      country_code: '+91',
      purpose: 'login',
    });

    expect(await screen.findByTestId('dev-otp-hint')).toHaveTextContent('482910');
    expect(screen.getByTestId('resend-countdown')).toHaveTextContent('Resend in 30s');
    expect(screen.getByRole('button', { name: /resend otp/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /change phone number/i })).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/6-digit verification code/i), '482910');
    await userEvent.click(screen.getByRole('button', { name: /verify & continue/i }));

    await waitFor(() => expect(screen.getByText('DASHBOARD HOME')).toBeInTheDocument());
    const verifyCall = callsTo(fetchMock, '/api/auth/phone/verify')[0];
    expect(JSON.parse(String(verifyCall?.[1]?.body))).toEqual({ challenge_ref: 'ch-1', code: '482910' });
    expect(localStorage.getItem('kanjoos_access_token')).toBeNull();
  });

  it('validates phone format inline before requesting an OTP', async () => {
    const fetchMock = makeFetchMock({});
    vi.stubGlobal('fetch', fetchMock);
    renderAuth();

    await userEvent.type(screen.getByLabelText(/phone number/i), '123');
    await userEvent.click(screen.getByRole('button', { name: /send otp/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/valid 7–15 digit phone number/i);
    expect(callsTo(fetchMock, '/api/auth/phone/request-otp')).toHaveLength(0);
  });

  it('shows a resend cooldown countdown and resends when it expires', async () => {
    const fetchMock = makeFetchMock({
      '/api/auth/phone/request-otp': () =>
        jsonResponse({ challenge_ref: 'ch-2', expires_in: 300, resend_after: 1, delivery: 'sent' }),
      '/api/auth/phone/resend': () =>
        jsonResponse({ challenge_ref: 'ch-2', expires_in: 300, resend_after: 30, delivery: 'sent' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    renderAuth();

    await userEvent.type(screen.getByLabelText(/phone number/i), '9876543210');
    await userEvent.click(screen.getByRole('button', { name: /send otp/i }));
    expect(await screen.findByTestId('resend-countdown')).toHaveTextContent('Resend in 1s');
    expect(screen.queryByTestId('dev-otp-hint')).not.toBeInTheDocument();

    await waitFor(() => expect(screen.getByRole('button', { name: /resend otp/i })).toBeEnabled(), { timeout: 2500 });
    await userEvent.click(screen.getByRole('button', { name: /resend otp/i }));
    await waitFor(() => expect(callsTo(fetchMock, '/api/auth/phone/resend')).toHaveLength(1));
    expect(JSON.parse(String(callsTo(fetchMock, '/api/auth/phone/resend')[0]?.[1]?.body))).toEqual({ challenge_ref: 'ch-2' });
    expect(screen.getByTestId('resend-countdown')).toHaveTextContent('Resend in 30s');
  });

  it('collects name, terms & privacy consent, and optional recovery email in register mode', async () => {
    const fetchMock = makeFetchMock({
      '/api/auth/phone/request-otp': () =>
        jsonResponse({ challenge_ref: 'ch-reg', expires_in: 300, resend_after: 30, delivery: 'sent' }),
      '/api/auth/phone/verify': () => authResponse(),
    });
    vi.stubGlobal('fetch', fetchMock);
    renderAuth();

    await userEvent.click(screen.getByRole('tab', { name: /create account/i }));
    await userEvent.type(screen.getByLabelText(/phone number/i), '9876543210');
    await userEvent.click(screen.getByRole('button', { name: /send otp/i }));
    expect(await screen.findByLabelText(/full name/i)).toBeInTheDocument();
    expect(screen.getByText(/recommended for account recovery/i)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/full name/i), 'Asha Sharma');
    await userEvent.type(screen.getByLabelText(/email \(optional\)/i), 'asha@example.com');
    await userEvent.click(screen.getByRole('checkbox', { name: /terms of service/i }));
    await userEvent.click(screen.getByRole('checkbox', { name: /privacy policy/i }));
    await userEvent.type(screen.getByLabelText(/6-digit verification code/i), '123456');
    await userEvent.click(screen.getByRole('button', { name: /verify & continue/i }));

    await waitFor(() => expect(screen.getByText('DASHBOARD HOME')).toBeInTheDocument());
    expect(JSON.parse(String(callsTo(fetchMock, '/api/auth/phone/verify')[0]?.[1]?.body))).toEqual({
      challenge_ref: 'ch-reg',
      code: '123456',
      name: 'Asha Sharma',
      accept_terms: true,
      accept_privacy: true,
      email: 'asha@example.com',
    });
  });

  it('guides an unregistered phone from login to create account with a fresh OTP', async () => {
    let verifyCalls = 0;
    const fetchMock = makeFetchMock({
      '/api/auth/phone/request-otp': () =>
        jsonResponse({
          challenge_ref: 'ch-switch',
          expires_in: 300,
          resend_after: 0,
          delivery: 'mock',
          mock_provider: true,
          dev_otp: '654321',
        }),
      '/api/auth/phone/verify': () => {
        verifyCalls += 1;
        if (verifyCalls === 1) {
          return jsonResponse({
            detail: {
              code: 'phone_not_registered',
              message: 'No account is linked to this number yet. Switch to Create account to sign up.',
            },
          }, 401);
        }
        return authResponse();
      },
    });
    vi.stubGlobal('fetch', fetchMock);
    renderAuth();

    await userEvent.type(screen.getByLabelText(/phone number/i), '9876543210');
    await userEvent.click(screen.getByRole('button', { name: /send otp/i }));
    expect(await screen.findByTestId('dev-otp-hint')).toHaveTextContent('654321');
    await userEvent.type(screen.getByLabelText(/6-digit verification code/i), '654321');
    await userEvent.click(screen.getByRole('button', { name: /verify & continue/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/no account is linked to this number/i);
    const switchButton = screen.getByRole('button', { name: /create account with this number/i });
    await userEvent.click(switchButton);

    expect(await screen.findByLabelText(/full name/i)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /create account/i })).toHaveAttribute('aria-selected', 'true');
    const requests = callsTo(fetchMock, '/api/auth/phone/request-otp');
    expect(requests).toHaveLength(2);
    expect(JSON.parse(String(requests[1]?.[1]?.body))).toEqual({
      phone_number: '9876543210',
      country_code: '+91',
      purpose: 'register',
    });

    await userEvent.type(screen.getByLabelText(/full name/i), 'Asha Sharma');
    await userEvent.click(screen.getByRole('checkbox', { name: /terms of service/i }));
    await userEvent.click(screen.getByRole('checkbox', { name: /privacy policy/i }));
    await userEvent.type(screen.getByLabelText(/6-digit verification code/i), '654321');
    await userEvent.click(screen.getByRole('button', { name: /verify & continue/i }));
    await waitFor(() => expect(screen.getByText('DASHBOARD HOME')).toBeInTheDocument());
  });

  it('runs the email recovery restricted login and step-up promotion', async () => {
    const fetchMock = makeFetchMock({
      '/api/auth/recovery/start': () =>
        jsonResponse({
          status: 'accepted',
          challenge_ref: 'rec-1',
          masked_email: 'a***@example.com',
          expires_in: 300,
          resend_after: 25,
          delivery: 'mock',
          mock_provider: true,
          dev_otp: '135790',
        }),
      '/api/auth/recovery/verify': () => authResponse(phoneUser, 'recovery_restricted'),
      '/api/auth/recovery/step-up': () =>
        jsonResponse({ factor: 'totp', requires_code: true }),
      '/api/auth/recovery/step-up/verify': () =>
        jsonResponse({ ok: true, session_scope: 'full', user: phoneUser }),
    });
    vi.stubGlobal('fetch', fetchMock);
    renderAuth();

    await userEvent.click(screen.getByRole('button', { name: /can't access your phone\?/i }));
    await userEvent.type(screen.getByLabelText(/recovery email/i), 'asha@example.com');
    await userEvent.click(screen.getByRole('button', { name: /send recovery code/i }));

    expect(await screen.findByText(/a\*\*\*@example\.com/)).toBeInTheDocument();
    expect(screen.getByTestId('dev-otp-hint')).toHaveTextContent('135790');

    await userEvent.type(screen.getByLabelText(/6-digit recovery code/i), '135790');
    await userEvent.click(screen.getByRole('button', { name: /verify recovery code/i }));

    expect(await screen.findByTestId('restricted-session-panel')).toHaveTextContent(/restricted recovery session/i);
    expect(screen.getByRole('button', { name: /authenticator app \(totp\)/i })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /authenticator app \(totp\)/i }));
    await userEvent.type(await screen.findByLabelText(/6-digit step-up code/i), '654321');
    await userEvent.click(screen.getByRole('button', { name: /verify & unlock full access/i }));

    await waitFor(() => expect(screen.getByText('DASHBOARD HOME')).toBeInTheDocument());
    expect(JSON.parse(String(callsTo(fetchMock, '/api/auth/recovery/step-up/verify')[0]?.[1]?.body))).toMatchObject({
      code: '654321',
      factor: 'totp',
    });
  });

  it('keeps secondary email/password login and MFA challenge handling', async () => {
    const fetchMock = makeFetchMock({
      '/api/auth/login': (init) => {
        const body = JSON.parse(String(init?.body)) as { mfa_code?: string };
        if (!body.mfa_code) {
          return jsonResponse({ detail: { code: 'mfa_required', message: 'MFA code required' } }, 403);
        }
        return authResponse();
      },
    });
    vi.stubGlobal('fetch', fetchMock);
    renderAuth();

    await userEvent.click(screen.getByRole('button', { name: /email & password/i }));
    await userEvent.type(screen.getByLabelText(/^email$/i), 'student@example.com');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'password123');
    await userEvent.click(legacyLoginButton());

    expect(await screen.findByLabelText(/authenticator or recovery code/i)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/authenticator or recovery code/i), '112233');
    await userEvent.click(screen.getByRole('button', { name: /verify and log in/i }));

    await waitFor(() => expect(screen.getByText('DASHBOARD HOME')).toBeInTheDocument());
    expect(JSON.parse(String(callsTo(fetchMock, '/api/auth/login')[1]?.[1]?.body))).toEqual({
      email: 'student@example.com',
      password: 'password123',
      mfa_code: '112233',
    });
  });

  it('explores the fictional demo account without storing an access token in localStorage', async () => {
    let meCalls = 0;
    const fetchMock = makeFetchMock({
      '/api/auth/demo': () => authResponse(demoUser),
      '/api/auth/me': () => (meCalls++ === 0 ? jsonResponse({ detail: 'Not authenticated' }, 401) : jsonResponse(demoUser)),
    });
    vi.stubGlobal('fetch', fetchMock);
    renderAuth();

    await userEvent.click(screen.getByRole('button', { name: /explore fictional demo account/i }));
    await waitFor(() => expect(screen.getByText('DASHBOARD HOME')).toBeInTheDocument());
    expect(callsTo(fetchMock, '/api/auth/demo')[0]?.[1]?.method).toBe('POST');
    expect(localStorage.getItem('kanjoos_access_token')).toBeNull();
  });

  it('shows API error on invalid legacy credentials', async () => {
    vi.stubGlobal('fetch', makeFetchMock({
      '/api/auth/login': () => jsonResponse({ detail: 'Invalid email or password' }, 401),
    }));
    renderAuth();
    await userEvent.click(screen.getByRole('button', { name: /email & password/i }));
    await userEvent.type(screen.getByLabelText(/^email$/i), 'wrong@example.com');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'wrongpass');
    await userEvent.click(legacyLoginButton());
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Invalid email or password'));
  });

  it('never double-prefixes the dial code when a full phone number is pasted', async () => {
    const fetchMock = makeFetchMock({
      '/api/auth/phone/request-otp': () =>
        jsonResponse({
          challenge_ref: 'ch-intl',
          expires_in: 300,
          resend_after: 30,
          delivery: 'mock',
          mock_provider: true,
          dev_otp: '391204',
        }),
      '/api/auth/phone/verify': () => authResponse(),
    });
    vi.stubGlobal('fetch', fetchMock);
    renderAuth();

    await userEvent.type(screen.getByLabelText(/phone number/i), '+91 98888 77777');
    await userEvent.click(screen.getByRole('button', { name: /send otp/i }));
    expect(await screen.findByTestId('dev-otp-hint')).toHaveTextContent('391204');
    expect(JSON.parse(String(callsTo(fetchMock, '/api/auth/phone/request-otp')[0]?.[1]?.body))).toEqual({
      phone_number: '+91 98888 77777',
      purpose: 'login',
    });

    await userEvent.type(screen.getByLabelText(/6-digit verification code/i), '391204');
    await userEvent.click(screen.getByRole('button', { name: /verify & continue/i }));
    await waitFor(() => expect(screen.getByText('DASHBOARD HOME')).toBeInTheDocument());
  });

  it('strips a redundant national dial-code prefix before requesting an OTP', async () => {
    const fetchMock = makeFetchMock({
      '/api/auth/phone/request-otp': () =>
        jsonResponse({ challenge_ref: 'ch-prefix', expires_in: 300, resend_after: 30, delivery: 'sent' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    renderAuth();

    await userEvent.type(screen.getByLabelText(/phone number/i), '919888877777');
    await userEvent.click(screen.getByRole('button', { name: /send otp/i }));
    await waitFor(() => expect(callsTo(fetchMock, '/api/auth/phone/request-otp')).toHaveLength(1));
    expect(JSON.parse(String(callsTo(fetchMock, '/api/auth/phone/request-otp')[0]?.[1]?.body))).toEqual({
      phone_number: '9888877777',
      country_code: '+91',
      purpose: 'login',
    });
  });

  it('shows the Retry-After wait time when OTP requests are rate limited', async () => {
    const rateLimited = new Response(
      JSON.stringify({ detail: { code: 'otp_rate_limited', message: 'Too many codes requested for this contact.' } }),
      { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '600' } },
    );
    vi.stubGlobal('fetch', makeFetchMock({ '/api/auth/phone/request-otp': () => rateLimited }));
    renderAuth();

    await userEvent.type(screen.getByLabelText(/phone number/i), '9888877777');
    await userEvent.click(screen.getByRole('button', { name: /send otp/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/too many codes requested.*try again in 600s/i);
  });
});
