import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { PhoneSecuritySection } from './PhoneSecuritySection';
import { AuthProvider } from '../contexts/AuthContext';
import { ToastProvider } from '../contexts/ToastContext';

const overview = {
  account_uuid: 'uuid-123',
  phone: { masked: '+91******3210', verified: true, country_code: '+91' },
  email: { masked: 'a***@example.com', verified: true, id: 9 },
  primary_method: 'phone_otp',
  recovery_methods: ['phone_otp', 'verified_email'],
  step_up_required: false,
  recent_events: [
    { id: 1, event_type: 'phone_login', outcome: 'success', created_at: '2026-12-27T10:00:00Z', details: null },
  ],
  recent_contact_changes: [
    { id: 2, kind: 'email_verified', status: 'completed', created_at: '2026-12-26T10:00:00Z' },
  ],
  sessions: [
    { jti: 'jti-current', created_at: '2026-12-27T09:00:00Z', expires_at: '2026-12-27T10:00:00Z', device_label: 'Chrome on Windows', current: true, session_scope: 'full' },
    { jti: 'jti-other', created_at: '2026-12-26T09:00:00Z', expires_at: '2026-12-26T10:00:00Z', device_label: 'Phone App', current: false, session_scope: 'full' },
  ],
  alerts: [],
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Handler = (init?: RequestInit) => Response | Promise<Response>;

function makeFetchMock(overrides: Record<string, Handler>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    for (const [suffix, handler] of Object.entries(overrides)) {
      if (url.endsWith(suffix)) return handler(init);
    }
    if (url.endsWith('/api/auth/security/overview')) return jsonResponse(overview);
    if (url.endsWith('/api/auth/me')) return jsonResponse({
      id: 1, name: 'Asha', is_demo: false, created_at: '2026-12-01T00:00:00Z', primary_method: 'phone_otp',
    });
    if (url.endsWith('/api/auth/refresh')) return jsonResponse({ detail: 'Refresh expired' }, 401);
    return jsonResponse({ ok: true });
  });
}

function renderSection() {
  return render(
    <AuthProvider>
      <ToastProvider>
        <MemoryRouter>
          <PhoneSecuritySection />
        </MemoryRouter>
      </ToastProvider>
    </AuthProvider>,
  );
}

function callsTo(fetchMock: ReturnType<typeof makeFetchMock>, suffix: string) {
  return fetchMock.mock.calls.filter(([url]) => String(url).endsWith(suffix));
}

describe('PhoneSecuritySection', () => {
  beforeEach(() => {
    localStorage.clear();
    document.cookie = 'kanjoos_csrf=csrf-test; path=/';
  });

  afterEach(() => {
    document.cookie = 'kanjoos_csrf=; path=/; max-age=0';
  });

  it('renders the security overview driven by GET /api/auth/security/overview', async () => {
    const fetchMock = makeFetchMock({});
    vi.stubGlobal('fetch', fetchMock);
    renderSection();

    expect(await screen.findByText('+91******3210')).toBeInTheDocument();
    expect(screen.getByText('a***@example.com')).toBeInTheDocument();
    expect(screen.getByText('Phone OTP')).toBeInTheDocument();
    expect(screen.getByText('phone_otp')).toBeInTheDocument();
    expect(screen.getByText('phone_login')).toBeInTheDocument();
    expect(screen.getByText('email_verified')).toBeInTheDocument();
    expect(screen.getByText('Chrome on Windows')).toBeInTheDocument();
    expect(screen.getByText('Phone App')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /log out all sessions/i })).toBeInTheDocument();
    expect(callsTo(fetchMock, '/api/auth/security/overview').length).toBeGreaterThan(0);
    expect(callsTo(fetchMock, '/api/auth/security/overview')[0]?.[1]?.credentials).toBe('include');

    await userEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(callsTo(fetchMock, '/api/auth/sessions/revoke')).toHaveLength(1));
    expect(JSON.parse(String(callsTo(fetchMock, '/api/auth/sessions/revoke')[0]?.[1]?.body))).toEqual({ jti: 'jti-other' });
  });

  it('shows a restricted-session banner with step-up action when step_up_required is true', async () => {
    let promoted = false;
    vi.stubGlobal('fetch', makeFetchMock({
      '/api/auth/security/overview': () => jsonResponse({ ...overview, step_up_required: !promoted }),
      '/api/auth/recovery/step-up': () => jsonResponse({ factor: 'phone_otp', challenge_ref: 'su-1', resend_after: 20, mock_provider: true, dev_otp: '987654' }),
      '/api/auth/recovery/step-up/verify': () => {
        promoted = true;
        return jsonResponse({ ok: true, session_scope: 'full', user: {} });
      },
    }));
    renderSection();

    expect(await screen.findByTestId('restricted-banner')).toHaveTextContent(/restricted session/i);
    expect(screen.getByRole('button', { name: /log out all sessions/i })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: /phone otp/i }));
    expect(await screen.findByTestId('dev-otp-hint')).toHaveTextContent('987654');
    await userEvent.type(screen.getByLabelText(/6-digit step-up code/i), '987654');
    await userEvent.click(screen.getByRole('button', { name: /verify & unlock/i }));
    await waitFor(() => expect(screen.queryByTestId('restricted-banner')).not.toBeInTheDocument());
  });

  it('shows the step-up banner when a sensitive request returns 403 step_up_required', async () => {
    vi.stubGlobal('fetch', makeFetchMock({
      '/api/auth/phone/change/request': () =>
        jsonResponse({ detail: { code: 'step_up_required', message: 'Verify a second factor' } }, 403),
    }));
    renderSection();
    await screen.findByText('+91******3210');

    await userEvent.click(screen.getByRole('button', { name: /change phone/i }));
    await userEvent.type(screen.getByLabelText(/new phone number/i), '9000000001');
    await userEvent.click(screen.getByRole('button', { name: /send verification code/i }));

    expect(await screen.findByTestId('restricted-banner')).toHaveTextContent(/restricted session/i);
  });

  it('runs the step-up-gated phone change flow with dev mock hint', async () => {
    let phoneChanged = false;
    const fetchMock = makeFetchMock({
      '/api/auth/phone/change/request': () =>
        jsonResponse({
          challenge_ref: 'pc-1',
          new_phone_masked: '+91******0001',
          expires_in: 300,
          resend_after: 30,
          delivery: 'mock',
          mock_provider: true,
          dev_otp: '222333',
        }),
      '/api/auth/phone/change/confirm': () => {
        phoneChanged = true;
        return jsonResponse({ ok: true, phone: { masked: '+91******0001', verified: true }, account_uuid: 'uuid-123', revoked_sessions: 1, access_token: 'new', user: {} });
      },
      '/api/auth/security/overview': () => jsonResponse({
        ...overview,
        phone: phoneChanged
          ? { masked: '+91******0001', verified: true, country_code: '+91' }
          : overview.phone,
      }),
    });
    vi.stubGlobal('fetch', fetchMock);
    renderSection();
    await screen.findByText('+91******3210');

    await userEvent.click(screen.getByRole('button', { name: /change phone/i }));
    await userEvent.type(screen.getByLabelText(/new phone number/i), '9000000001');
    await userEvent.click(screen.getByRole('button', { name: /send verification code/i }));

    expect(await screen.findByText(/\+91\*\*\*\*\*\*0001/)).toBeInTheDocument();
    expect(screen.getByTestId('dev-otp-hint')).toHaveTextContent('222333');
    await userEvent.type(screen.getByLabelText(/new phone verification code/i), '222333');
    await userEvent.click(screen.getByRole('button', { name: /confirm new phone/i }));

    await waitFor(() => expect(callsTo(fetchMock, '/api/auth/phone/change/confirm')).toHaveLength(1));
    expect(JSON.parse(String(callsTo(fetchMock, '/api/auth/phone/change/request')[0]?.[1]?.body))).toEqual({
      phone_number: '9000000001',
      country_code: '+91',
    });
    expect((callsTo(fetchMock, '/api/auth/phone/change/request')[0]?.[1]?.headers as Headers).get('X-CSRF-Token')).toBe('csrf-test');
  });

  it('adds/verifies and removes an optional recovery email', async () => {
    let emailRemoved = false;
    const fetchMock = makeFetchMock({
      '/api/auth/email/request': () =>
        jsonResponse({ challenge_ref: 'em-1', masked_email: 'n***@example.com', expires_in: 300, resend_after: 30, delivery: 'sent' }),
      '/api/auth/email/verify': () => jsonResponse({ ok: true, email: { masked: 'n***@example.com', verified: true } }),
      '/api/auth/email/9': () => {
        emailRemoved = true;
        return jsonResponse({ ok: true });
      },
      '/api/auth/security/overview': () => jsonResponse({ ...overview, email: emailRemoved ? null : overview.email }),
    });
    vi.stubGlobal('fetch', fetchMock);
    renderSection();
    await screen.findByText('a***@example.com');

    await userEvent.click(screen.getByRole('button', { name: /change email/i }));
    await userEvent.type(screen.getByLabelText(/email address/i), 'new@example.com');
    await userEvent.click(screen.getByRole('button', { name: /send verification code/i }));
    expect(await screen.findByText(/n\*\*\*@example\.com/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/email verification code/i), '445566');
    await userEvent.click(screen.getByRole('button', { name: /verify email/i }));
    await waitFor(() => expect(callsTo(fetchMock, '/api/auth/email/verify')).toHaveLength(1));

    await userEvent.click(screen.getByRole('button', { name: /remove email/i }));
    await waitFor(() => expect(callsTo(fetchMock, '/api/auth/email/9')).toHaveLength(1));
    expect(callsTo(fetchMock, '/api/auth/email/9')[0]?.[1]?.method).toBe('DELETE');
  });
});
