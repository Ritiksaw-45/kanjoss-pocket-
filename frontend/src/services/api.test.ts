import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  api,
  clearLegacyToken,
  getCsrfToken,
  notificationItems,
  setUnauthorizedHandler,
  TOKEN_KEY,
} from './api';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function setCsrfCookie(value = 'csrf-abc123') {
  document.cookie = `kanjoos_csrf=${value}; path=/`;
}

function clearCsrfCookie() {
  document.cookie = 'kanjoos_csrf=; path=/; max-age=0';
}

const authUser = {
  id: 1,
  public_id: 'uuid-123',
  name: 'Asha',
  phone_masked: '+91******3210',
  phone_verified: true,
  email_masked: null,
  email_verified: false,
  is_demo: false,
  created_at: '2026-12-27T00:00:00Z',
  primary_method: 'phone_otp' as const,
};

describe('typed API service (cookie session mode)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    localStorage.clear();
    sessionStorage.clear();
    clearCsrfCookie();
    setUnauthorizedHandler(null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearCsrfCookie();
    setUnauthorizedHandler(null);
  });

  it('sends credentials: include and X-CSRF-Token on POST/PATCH/DELETE, never Authorization from localStorage', async () => {
    localStorage.setItem(TOKEN_KEY, 'legacy-should-be-cleared');
    clearLegacyToken();
    setCsrfCookie('csrf-xyz');
    expect(getCsrfToken()).toBe('csrf-xyz');
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();

    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ id: 7, amount: '120.00', type: 'expense' }));
    await api.createTransaction({
      amount: '120.00',
      type: 'expense',
      category: 'Food',
      description: 'Lunch',
    });
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe('/api/transactions');
    expect(init?.credentials).toBe('include');
    expect((init?.headers as Headers).get('X-CSRF-Token')).toBe('csrf-xyz');
    expect((init?.headers as Headers).get('Authorization')).toBeNull();
    expect((init?.headers as Headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toMatchObject({ amount: '120.00', description: 'Lunch' });

    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ ok: true }));
    await api.deleteTransaction(7);
    expect(vi.mocked(fetch).mock.calls[1][1]?.credentials).toBe('include');
    expect((vi.mocked(fetch).mock.calls[1][1]?.headers as Headers).get('X-CSRF-Token')).toBe('csrf-xyz');
  });

  it('sends credentials: include on GET without CSRF header', async () => {
    setCsrfCookie();
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({
      starting_balance: '1000.00',
      total_income: '2000.00',
      total_expenses: '500.00',
      balance: '2500.00',
    }));
    const result = await api.getWallet();
    expect(result.balance).toBe('2500.00');
    const init = vi.mocked(fetch).mock.calls[0][1];
    expect(init?.credentials).toBe('include');
    expect((init?.headers as Headers).get('X-CSRF-Token')).toBeNull();
  });

  it('refreshes once on 401 and retries the original request', async () => {
    setCsrfCookie();
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse({ detail: 'Token expired' }, 401))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'new', csrf_token: 'csrf-new', user: authUser, session_scope: 'full' }))
      .mockResolvedValueOnce(jsonResponse(authUser));

    const me = await api.me();
    expect(me.public_id).toBe('uuid-123');
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toEqual([
      '/api/auth/me',
      '/api/auth/refresh',
      '/api/auth/me',
    ]);
    expect(vi.mocked(fetch).mock.calls[1][1]?.credentials).toBe('include');
    expect((vi.mocked(fetch).mock.calls[1][1]?.headers as Headers).get('X-CSRF-Token')).toBe('csrf-abc123');
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('invokes unauthorized handler when refresh fails, without recursing', async () => {
    setCsrfCookie();
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse({ detail: 'Token expired' }, 401))
      .mockResolvedValueOnce(jsonResponse({ detail: 'Refresh expired' }, 401));

    await expect(api.me()).rejects.toBeInstanceOf(ApiError);
    expect(vi.mocked(fetch).mock.calls).toHaveLength(2);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('does not attempt refresh on login/verification 401s', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ detail: 'Invalid email or password' }, 401));
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    await expect(api.login({ email: 'a@b.com', password: 'wrong' })).rejects.toThrow('Invalid email or password');
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toEqual(['/api/auth/login']);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('exposes structured error codes on ApiError.detail.code', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ detail: { code: 'step_up_required', message: 'Verify a second factor to continue' } }, 403),
    );
    try {
      await api.securityOverview();
      expect.unreachable('expected ApiError');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      const apiErr = err as ApiError;
      expect(apiErr.status).toBe(403);
      expect(apiErr.code).toBe('step_up_required');
      expect((apiErr.detail as { code: string; message: string }).code).toBe('step_up_required');
      expect(apiErr.message).toBe('Verify a second factor to continue');
    }
  });

  it('clears legacy access token on bootstrap and never stores new ones', async () => {
    localStorage.setItem(TOKEN_KEY, 'old-token');
    clearLegacyToken();
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();

    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({
      access_token: 'should-not-be-persisted',
      csrf_token: 'csrf-fresh',
      session_scope: 'full',
      user: authUser,
    }));
    await api.phoneVerify({ challenge_ref: 'ref', code: '123456' });
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it('provides typed methods for all phone-first auth endpoints', async () => {
    setCsrfCookie();
    vi.mocked(fetch).mockImplementation(async () => jsonResponse({ ok: true }));

    await api.phoneRequestOtp({ phone_number: '9876543210', country_code: '+91', purpose: 'register' });
    await api.phoneResend({ challenge_ref: 'c1' });
    await api.phoneVerify({ challenge_ref: 'c1', code: '123456', name: 'Asha', accept_terms: true, accept_privacy: true });
    await api.recoveryStart({ email: 'asha@example.com' });
    await api.recoveryVerify({ challenge_ref: 'r1', code: '654321' });
    await api.recoveryStepUp({ factor: 'phone_otp' });
    await api.recoveryStepUpVerify({ code: '123456', factor: 'phone_otp' });
    await api.securityOverview();
    await api.sessions();
    await api.revokeSession('jti-1');
    await api.logoutAll();
    await api.phoneChangeRequest({ phone_number: '9000000001', country_code: '+91' });
    await api.phoneChangeConfirm({ challenge_ref: 'pc1', code: '111111' });
    await api.emailRequest({ email: 'new@example.com' });
    await api.emailVerify({ challenge_ref: 'e1', code: '222222' });
    await api.removeEmail(9);

    expect(vi.mocked(fetch).mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${String(url)}`)).toEqual([
      'POST /api/auth/phone/request-otp',
      'POST /api/auth/phone/resend',
      'POST /api/auth/phone/verify',
      'POST /api/auth/recovery/start',
      'POST /api/auth/recovery/verify',
      'POST /api/auth/recovery/step-up',
      'POST /api/auth/recovery/step-up/verify',
      'GET /api/auth/security/overview',
      'GET /api/auth/sessions',
      'POST /api/auth/sessions/revoke',
      'POST /api/auth/logout-all',
      'POST /api/auth/phone/change/request',
      'POST /api/auth/phone/change/confirm',
      'POST /api/auth/email/request',
      'POST /api/auth/email/verify',
      'DELETE /api/auth/email/9',
    ]);
    expect(vi.mocked(fetch).mock.calls.every(([, init]) => init?.credentials === 'include')).toBe(true);
  });

  it('extracts readable error messages from detail payloads and builds query strings', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ detail: 'Not enough balance' }, 400));
    await expect(api.whatIf({ hypothetical_expense: '999999.00' })).rejects.toThrow('Not enough balance');

    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ detail: [{ loc: ['body', 'amount'], msg: 'Invalid amount' }] }, 422),
    );
    await expect(api.whatIf({ hypothetical_expense: '-1' })).rejects.toThrow('body.amount: Invalid amount');

    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ items: [], total: 0, summary: { income: '0.00', expense: '0.00' } }));
    await api.getWalletHistory({ q: 'lunch', type: 'expense', sort: 'amount_desc' });
    expect(vi.mocked(fetch).mock.calls[2][0]).toContain('q=lunch&type=expense&sort=amount_desc');
    expect(notificationItems({ items: [{ id: 1, title: 'Hi', message: 'Test', is_read: false, created_at: '2026-12-26' }] })).toHaveLength(1);
    expect(notificationItems(undefined)).toEqual([]);
  });
});
