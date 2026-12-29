import type {
  AuthResponse,
  EmailRequestResponse,
  EmailVerifyResponse,
  LogoutAllResponse,
  PhoneChangeConfirmResponse,
  PhoneChangeRequestResponse,
  PhoneOtpChallenge,
  PhoneOtpPurpose,
  RecoveryStartResponse,
  RefreshResponse,
  SecurityOverview,
  SessionsResponse,
  StepUpFactor,
  StepUpStartResponse,
  StepUpVerifyResponse,
  BudgetsResponse,
  BudgetInput,
  Budget,
  ChatResponse,
  Conversation,
  ConversationDetail,
  Contribution,
  DashboardAnalyticsResponse,
  DashboardResponse,
  DemoAccountsResponse,
  DemoResetResponse,
  Difficulty,
  GameSession,
  Goal,
  GoalInput,
  GoalSimulation,
  LanguageCode,
  Lesson,
  MLModelInfo,
  MarketData,
  MonthlyReport,
  Notification,
  OkResponse,
  Payment,
  PaymentConfirmResponse,
  PaymentHistoryResponse,
  PaymentInitiateRequest,
  PaymentInitiateResponse,
  PaymentInput,
  PaymentLookupResponse,
  PaymentMeResponse,
  PaymentReceipt,
  PaymentRequestRecord,
  PaymentRequestsResponse,
  PaymentsResponse,
  Portfolio,
  PocketStrength,
  PocketStrengthBreakdown,
  PrismKind,
  PrismResponse,
  QRPayloadResponse,
  QRScanResponse,
  Quiz,
  QuizAttemptResponse,
  RemainingMoney,
  ScenarioDecision,
  ScenarioResponse,
  Settings,
  SpendingClusters,
  SpendingTrend,
  Transaction,
  TransactionInput,
  TransactionSort,
  TransactionType,
  TranslateResponse,
  User,
  WalletHistoryResponse,
  WalletSummary,
  WhatIfResponse,
  GameAccount,
  ExpensePlanCheck,
  GameAction,
  GameHolding,
  PortfolioExtended,
  GameTrade,
  WatchlistItem,
  MarketSearchResult,
  MarketQuote,
  GameChatRequest,
  GameChatResponse,
  GameTranslateRequest,
  GameTranslateResponse,
  AlchemyResponse,
  AlchemyQuizResult,
  MarketSearchItem,
  MarketQuoteItem,
  VirtualTrade,
  GameChatTreeRequest,
  GameChatTreeResponse,
} from '../types';
import { AUTH_EVENT_KEY } from '../utils/constants';

export { AUTH_EVENT_KEY };

// Empty string means same-origin (/api/...), which works with the Vite dev proxy,
// FastAPI standalone serving, and the nginx reverse proxy in Docker.
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '';
/** Legacy storage key; never written in cookie-session mode. */
export const TOKEN_KEY = 'kanjoos_access_token';
export const CSRF_COOKIE_NAME = 'kanjoos_csrf';

export class ApiError extends Error {
  status: number;
  /** Inner `detail` payload (e.g. `{ code: 'step_up_required', message }`) when structured. */
  detail: unknown;

  constructor(status: number, message: string, detail?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }

  get code(): string | undefined {
    if (this.detail && typeof this.detail === 'object' && 'code' in this.detail) {
      const code = (this.detail as { code?: unknown }).code;
      return typeof code === 'string' ? code : undefined;
    }
    return undefined;
  }
}

type UnauthorizedHandler = () => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;
let currentSessionScope: 'full' | 'recovery_restricted' | null = null;

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler;
}

export function getSessionScope(): 'full' | 'recovery_restricted' | null {
  return currentSessionScope;
}

export function setSessionScope(scope: 'full' | 'recovery_restricted' | null): void {
  currentSessionScope = scope;
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const parts = document.cookie ? document.cookie.split(';') : [];
  for (const part of parts) {
    const entry = part.trim();
    if (entry.startsWith(`${name}=`)) {
      try {
        return decodeURIComponent(entry.slice(name.length + 1)) || null;
      } catch {
        return entry.slice(name.length + 1) || null;
      }
    }
  }
  return null;
}

/** Double-submit CSRF token from the readable `kanjoos_csrf` cookie. */
export function getCsrfToken(): string | null {
  return readCookie(CSRF_COOKIE_NAME);
}

/** True when a readable CSRF cookie indicates an active cookie-based session. */
export function hasSession(): boolean {
  return Boolean(getCsrfToken());
}

/** Remove any legacy access token left over from pre-cookie sessions. */
export function clearLegacyToken(): void {
  try {
    if (localStorage.getItem(TOKEN_KEY) !== null) localStorage.removeItem(TOKEN_KEY);
    if (sessionStorage.getItem(TOKEN_KEY) !== null) sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // storage unavailable
  }
}

clearLegacyToken();

/** @deprecated Access tokens live in HttpOnly cookies; kept for compatibility. */
export function getToken(): string | null {
  clearLegacyToken();
  return null;
}

/** @deprecated No-op in cookie mode; kept for compatibility. */
export function setToken(_token: string | null): void {
  clearLegacyToken();
}

/** Signal other browser tabs about authentication changes (never carries tokens). */
export function broadcastAuthEvent(type: 'login' | 'logout' | 'session_promoted'): void {
  const payload = { type, at: Date.now(), nonce: Math.random() };
  try {
    localStorage.setItem(AUTH_EVENT_KEY, JSON.stringify(payload));
    localStorage.removeItem(AUTH_EVENT_KEY);
  } catch {
    // storage unavailable
  }
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel(AUTH_EVENT_KEY);
      channel.postMessage(payload);
      channel.close();
    }
  } catch {
    // BroadcastChannel unavailable
  }
}

function extractDetail(payload: unknown): string {
  if (typeof payload === 'string') return payload;
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (typeof obj.detail === 'string') return obj.detail;
    if (obj.detail && typeof obj.detail === 'object' && !Array.isArray(obj.detail)) {
      const structured = obj.detail as Record<string, unknown>;
      if (typeof structured.message === 'string') return structured.message;
    }
    if (Array.isArray(obj.detail)) {
      return obj.detail
        .map((item) => {
          if (typeof item === 'string') return item;
          if (item && typeof item === 'object') {
            const err = item as Record<string, unknown>;
            const loc = Array.isArray(err.loc) ? err.loc.join('.') : '';
            return `${loc ? `${loc}: ` : ''}${String(err.msg ?? 'Invalid value')}`;
          }
          return String(item);
        })
        .join('; ');
    }
    if (typeof obj.message === 'string') return obj.message;
  }
  return 'Request failed. Please try again.';
}

function innerDetail(payload: unknown): unknown {
  if (payload && typeof payload === 'object' && 'detail' in payload) {
    return (payload as { detail: unknown }).detail;
  }
  return payload;
}

async function parseErrorPayload(response: Response): Promise<unknown> {
  try {
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  } catch {
    return null;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  skipUnauthorizedRedirect?: boolean;
  /** Skip refresh-on-401 for credential/challenge verification endpoints. */
  skipRefresh?: boolean;
  rawResponse?: boolean;
}

function buildHeaders(options: RequestOptions): Headers {
  const headers = new Headers();
  const method = options.method ?? 'GET';
  if (method === 'POST' || method === 'PATCH' || method === 'DELETE') {
    const csrf = getCsrfToken();
    if (csrf) headers.set('X-CSRF-Token', csrf);
  }
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  return headers;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 65_000;

function fetchOnce(path: string, options: RequestOptions): Promise<Response> {
  let controller: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  if (typeof AbortController !== 'undefined') {
    controller = new AbortController();
    if (options.signal) {
      if (options.signal.aborted) controller.abort();
      else options.signal.addEventListener('abort', () => controller?.abort(), { once: true });
    }
    timer = setTimeout(() => controller?.abort(), DEFAULT_REQUEST_TIMEOUT_MS);
  }
  return fetch(`${API_BASE_URL}${path}`, {
    method: options.method ?? 'GET',
    headers: buildHeaders(options),
    credentials: 'include',
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: controller?.signal ?? options.signal,
  }).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}

let refreshInFlight: Promise<boolean> | null = null;

/** Rotate HttpOnly session cookies once; concurrent 401s share the same attempt. */
export function refreshSession(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
        method: 'POST',
        headers: buildHeaders({ method: 'POST' }),
        credentials: 'include',
      });
      if (!response.ok) {
        setSessionScope(null);
        return false;
      }
      const body = (await response.json().catch(() => null)) as RefreshResponse | null;
      if (body?.session_scope) setSessionScope(body.session_scope);
      return true;
    } catch {
      setSessionScope(null);
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

function trackSessionScope(body: unknown): void {
  if (body && typeof body === 'object' && 'session_scope' in body) {
    const scope = (body as { session_scope?: unknown }).session_scope;
    if (scope === 'full' || scope === 'recovery_restricted') setSessionScope(scope);
  }
}

async function parseResponse<T>(response: Response, rawResponse = false): Promise<T> {
  if (!response.ok) {
    const payload = await parseErrorPayload(response);
    const message = extractDetail(payload);
    if (response.status === 401 && message === 'Request failed. Please try again.') {
      throw new ApiError(401, 'Your session has expired. Please log in again.', innerDetail(payload));
    }
    const retryAfter = response.status === 429 ? response.headers.get('Retry-After')?.trim() : null;
    const waitHint = retryAfter && /^\d+$/.test(retryAfter) ? ` (try again in ${retryAfter}s)` : '';
    throw new ApiError(response.status, `${message}${waitHint}`, innerDetail(payload));
  }
  if (rawResponse) return response as unknown as T;
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text) return undefined as T;
  try {
    const parsed = JSON.parse(text) as unknown;
    trackSessionScope(parsed);
    return parsed as T;
  } catch {
    return text as T;
  }
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  let response = await fetchOnce(path, options);

  if (response.status === 401 && !options.skipRefresh && path !== '/api/auth/refresh') {
    const refreshed = await refreshSession();
    if (refreshed) {
      // Retry the original request exactly once (no recursion).
      response = await fetchOnce(path, options);
    }
  }
  if (response.status === 401 && !options.skipUnauthorizedRedirect && path !== '/api/auth/refresh') {
    // A failed refresh (or an unrefreshable 401) ends the session.
    setSessionScope(null);
    unauthorizedHandler?.();
  }

  return parseResponse<T>(response, options.rawResponse);
}

function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  });
  const str = search.toString();
  return str ? `?${str}` : '';
}

/* ---------------- Auth ---------------- */
const CHALLENGE_OPTIONS = { skipRefresh: true, skipUnauthorizedRedirect: true } as const;

export const api = {
  /* Phone OTP (default) */
  phoneRequestOtp: (body: {
    phone_number: string;
    country_code?: string;
    purpose: PhoneOtpPurpose;
  }) => request<PhoneOtpChallenge>('/api/auth/phone/request-otp', { method: 'POST', body, ...CHALLENGE_OPTIONS }),

  phoneResend: (body: { challenge_ref: string }) =>
    request<PhoneOtpChallenge>('/api/auth/phone/resend', { method: 'POST', body, ...CHALLENGE_OPTIONS }),

  phoneVerify: (body: {
    challenge_ref: string;
    code: string;
    name?: string;
    accept_terms?: boolean;
    accept_privacy?: boolean;
    email?: string;
  }) => request<AuthResponse>('/api/auth/phone/verify', { method: 'POST', body, ...CHALLENGE_OPTIONS }),

  /* Controlled email fallback & recovery */
  recoveryStart: (body: { email?: string }) =>
    request<RecoveryStartResponse>('/api/auth/recovery/start', { method: 'POST', body, ...CHALLENGE_OPTIONS }),

  recoveryVerify: (body: { challenge_ref: string; code: string }) =>
    request<AuthResponse>('/api/auth/recovery/verify', { method: 'POST', body, ...CHALLENGE_OPTIONS }),

  recoveryStepUp: (body: { factor: StepUpFactor }) =>
    request<StepUpStartResponse>('/api/auth/recovery/step-up', { method: 'POST', body }),

  recoveryStepUpVerify: (body: { code: string; factor?: StepUpFactor; challenge_ref?: string }) =>
    request<StepUpVerifyResponse>('/api/auth/recovery/step-up/verify', {
      method: 'POST',
      body,
      ...CHALLENGE_OPTIONS,
    }),

  /* Security settings & sessions */
  securityOverview: () => request<SecurityOverview>('/api/auth/security/overview'),
  sessions: () => request<SessionsResponse>('/api/auth/sessions'),
  revokeSession: (jti: string) =>
    request<OkResponse>('/api/auth/sessions/revoke', { method: 'POST', body: { jti } }),
  logoutAll: () => request<LogoutAllResponse>('/api/auth/logout-all', { method: 'POST', body: {} }),

  phoneChangeRequest: (body: { phone_number: string; country_code?: string }) =>
    request<PhoneChangeRequestResponse>('/api/auth/phone/change/request', { method: 'POST', body }),
  phoneChangeConfirm: (body: { challenge_ref: string; code: string }) =>
    request<PhoneChangeConfirmResponse>('/api/auth/phone/change/confirm', {
      method: 'POST',
      body,
      ...CHALLENGE_OPTIONS,
    }),
  emailRequest: (body: { email: string }) =>
    request<EmailRequestResponse>('/api/auth/email/request', { method: 'POST', body }),
  emailVerify: (body: { challenge_ref: string; code: string }) =>
    request<EmailVerifyResponse>('/api/auth/email/verify', {
      method: 'POST',
      body,
      ...CHALLENGE_OPTIONS,
    }),
  removeEmail: (emailId: number | string) =>
    request<OkResponse>(`/api/auth/email/${emailId}`, { method: 'DELETE' }),

  /* Cookie session refresh */
  refresh: () => request<RefreshResponse>('/api/auth/refresh', { method: 'POST', skipRefresh: true }),

  /* Existing endpoints (preserved, secondary) */
  register: (body: { name: string; email: string; password: string }) =>
    request<AuthResponse>('/api/auth/register', { method: 'POST', body, ...CHALLENGE_OPTIONS }),

  login: (body: { email: string; password: string; mfa_code?: string }) =>
    request<AuthResponse>('/api/auth/login', { method: 'POST', body, ...CHALLENGE_OPTIONS }),

  demoLogin: () =>
    request<AuthResponse>('/api/auth/demo', { method: 'POST', body: {}, ...CHALLENGE_OPTIONS }),

  me: () => request<User>('/api/auth/me'),
  logout: () => request<OkResponse>('/api/auth/logout', { method: 'POST' }),
  changePassword: (body: { current_password: string; new_password: string }) =>
    request<AuthResponse & { revoked_sessions: number }>('/api/auth/change-password', {
      method: 'POST',
      body,
    }),
  mfaStatus: () => request<{ enabled: boolean; pending_setup: boolean }>('/api/auth/mfa/status'),
  mfaSetup: () =>
    request<{ secret: string; otpauth_uri: string; recovery_codes: string[]; note: string }>(
      '/api/auth/mfa/setup',
      { method: 'POST', body: {} },
    ),
  mfaEnable: (code: string) => request<{ ok: boolean; enabled: boolean }>('/api/auth/mfa/enable', { method: 'POST', body: { code } }),
  mfaDisable: (body: { password: string; code: string }) =>
    request<{ ok: boolean; enabled: boolean }>('/api/auth/mfa/disable', { method: 'POST', body }),

  /* ---------------- Dashboard ---------------- */
  getDashboard: () => request<DashboardResponse>('/api/dashboard'),
  getDashboardAnalytics: () => request<DashboardAnalyticsResponse>('/api/dashboard/analytics'),

  /* ---------------- Wallet & Transactions ---------------- */
  getWallet: () => request<WalletSummary>('/api/wallet'),
  getWalletHistory: (params: {
    q?: string;
    category?: string;
    date_from?: string;
    date_to?: string;
    type?: 'all' | TransactionType;
    sort?: TransactionSort;
  } = {}) => request<WalletHistoryResponse>(`/api/wallet/history${qs(params)}`),

  createTransaction: (body: TransactionInput) =>
    request<Transaction>('/api/transactions', { method: 'POST', body }),
  updateTransaction: (id: number | string, body: Partial<TransactionInput>) =>
    request<Transaction>(`/api/transactions/${id}`, { method: 'PATCH', body }),
  deleteTransaction: (id: number | string) =>
    request<OkResponse>(`/api/transactions/${id}`, { method: 'DELETE' }),

  /* ---------------- Budgets ---------------- */
  getBudgets: (period_start?: string) =>
    request<BudgetsResponse>(`/api/budgets${qs({ period_start })}`),
  createBudget: (body: BudgetInput) => request<Budget>('/api/budgets', { method: 'POST', body }),
  updateBudget: (id: number | string, body: Partial<BudgetInput>) =>
    request<Budget>(`/api/budgets/${id}`, { method: 'PATCH', body }),

  /* ---------------- Payment Planner ---------------- */
  getPayments: (status: 'all' | 'planned' | 'paid' = 'all') =>
    request<PaymentsResponse>(`/api/payments${qs({ status })}`),
  createPayment: (body: PaymentInput) => request<Payment>('/api/payments', { method: 'POST', body }),
  updatePayment: (id: number | string, body: Partial<PaymentInput>) =>
    request<Payment>(`/api/payments/${id}`, { method: 'PATCH', body }),
  deletePayment: (id: number | string) =>
    request<OkResponse>(`/api/payments/${id}`, { method: 'DELETE' }),
  markPaymentPaid: (id: number | string, createTransaction = true) =>
    request<{
      payment: Payment;
      transaction_created: boolean;
      transaction: Transaction | null;
      reserve_released: string;
    }>(`/api/payments/${id}/mark-paid`, { method: 'POST', body: { create_transaction: createTransaction } }),

  /* ---------------- QR / P2P Payments (simulated) ---------------- */
  getPaymentProfile: () => request<PaymentMeResponse>('/api/payments/me'),
  getMyQR: () =>
    request<QRPayloadResponse>(
      `/api/payments/qr/me${qs({ origin: typeof window !== 'undefined' ? window.location.origin : undefined })}`,
    ),
  generateMyQR: () =>
    request<QRPayloadResponse>(
      `/api/payments/qr/generate${qs({ origin: typeof window !== 'undefined' ? window.location.origin : undefined })}`,
      { method: 'POST', body: {} },
    ),
  resolvePublicQR: (token: string) =>
    request<QRScanResponse>(`/api/payments/qr/resolve/${encodeURIComponent(token)}`),
  revokeMyQR: () => request<{ revoked: boolean }>('/api/payments/qr/revoke', { method: 'POST', body: {} }),
  scanQR: (body: { qr_payload: string }) =>
    request<QRScanResponse>('/api/payments/qr/scan', { method: 'POST', body }),
  lookupPaymentUser: (body: { phone_number: string; country_code?: string }) =>
    request<PaymentLookupResponse>('/api/payments/lookup-user', { method: 'POST', body }),
  initiatePayment: (body: PaymentInitiateRequest) =>
    request<PaymentInitiateResponse>('/api/payments/initiate', { method: 'POST', body }),
  confirmPayment: (body: { transaction_id: number | string; idempotency_key?: string }) =>
    request<PaymentConfirmResponse>('/api/payments/confirm', { method: 'POST', body }),
  getPaymentHistory: () => request<PaymentHistoryResponse>('/api/payments/history'),
  getPaymentRequests: (status?: string) =>
    request<PaymentRequestsResponse>(`/api/payments/requests${qs({ status })}`),
  getPaymentReceipt: (transactionId: number | string) =>
    request<PaymentReceipt>(`/api/payments/${transactionId}`),
  createPaymentRequest: (body: { receiver_id?: number | string; phone_number?: string; amount: string; description?: string }) =>
    request<PaymentRequestRecord>('/api/payments/request', { method: 'POST', body }),
  acceptPaymentRequest: (id: number | string) =>
    request<PaymentConfirmResponse>(`/api/payments/${id}/accept`, { method: 'POST', body: {} }),
  createDemoPaymentAccounts: () =>
    request<DemoAccountsResponse>('/api/auth/demo-accounts', { method: 'POST', body: {} }),

  /* ---------------- Pocket Strength ---------------- */
  getPocketStrength: () => request<PocketStrength>('/api/pocket-strength'),
  getPocketStrengthBreakdown: () => request<PocketStrengthBreakdown>('/api/pocket-strength/breakdown'),

  /* ---------------- Remaining Money ---------------- */
  getRemainingMoney: (days?: number) =>
    request<RemainingMoney>(`/api/remaining-money${qs({ days })}`),
  whatIf: (body: { hypothetical_expense: string; category?: string }) =>
    request<WhatIfResponse>('/api/remaining-money/what-if', { method: 'POST', body }),

  /* ---------------- Savings Goals ---------------- */
  getSavingsGoals: () =>
    request<{ items: Goal[]; total_target: string; total_saved: string }>('/api/savings-goals'),
  createSavingsGoal: (body: GoalInput) =>
    request<Goal>('/api/savings-goals', { method: 'POST', body }),
  updateSavingsGoal: (id: number | string, body: Partial<GoalInput>) =>
    request<Goal>(`/api/savings-goals/${id}`, { method: 'PATCH', body }),
  addContribution: (id: number | string, body: { amount: string; note?: string }) =>
    request<{ goal: Goal; contribution: Contribution }>(
      `/api/savings-goals/${id}/contributions`,
      { method: 'POST', body },
    ),
  getContributionHistory: (id: number | string) =>
    request<{ items: Contribution[] }>(`/api/savings-goals/${id}/history`),
  simulateGoal: (body: {
    goal_id?: number | string;
    target_amount: string;
    current_saved: string;
    monthly_contribution: string;
    months: number;
  }) => request<GoalSimulation>('/api/savings-goals/simulate', { method: 'POST', body }),

  /* ---------------- Invest & Learn ---------------- */
  getMarket: (symbol = 'RELIANCE', range = '1y') =>
    request<MarketData>(`/api/game/market${qs({ symbol, range })}`),
  getPortfolio: () => request<Portfolio>('/api/game/portfolio'),
  portfolioDecision: (body: {
    symbol: string;
    action: 'buy' | 'sell';
    quantity: number;
    price: string | number;
  }) => request<{ portfolio: Portfolio; is_virtual: true }>('/api/game/portfolio/decision', { method: 'POST', body }),
  createGameSession: (body: { difficulty: Difficulty; starting_allowance?: string }) =>
    request<GameSession>('/api/game/session', { method: 'POST', body }),
  submitScenario: (body: {
    session_id: number | string;
    scenario_id: number | string;
    decision: ScenarioDecision;
    custom_amount?: string;
  }) => request<ScenarioResponse>('/api/game/scenario', { method: 'POST', body }),
  getGameHistory: () => request<{ items: GameSession[] }>('/api/game/history'),
  getLessons: () => request<{ lessons: Lesson[] }>('/api/game/lessons'),
  getQuizzes: () => request<{ quizzes: Quiz[] }>('/api/game/quizzes'),
  attemptQuiz: (body: { quiz_id: number | string; selected_index: number }) =>
    request<QuizAttemptResponse>('/api/game/quizzes/attempt', { method: 'POST', body }),

  /* ---------------- Virtual Stock Trading ---------------- */
  getGameAccount: () => request<GameAccount>('/api/game/account'),
  initGameAccount: (body?: { force_reinit?: boolean }) =>
    request<GameAccount>('/api/game/account/initialize', { method: 'POST', body: body ?? {} }),
  expensePlanCheck: () => request<ExpensePlanCheck>('/api/game/expense-plan-check'),
  acknowledgeExpensePlanChange: () =>
    request<{ expense_plan_version: number; game_reset: boolean; is_virtual: boolean }>(
      '/api/game/expense-plan/ack', { method: 'POST', body: {} },
    ),
  getHoldings: () => request<GameHolding[]>('/api/game/holdings'),
  getPortfolioExtended: () => request<PortfolioExtended>('/api/game/portfolio/extended'),
  buyStock: (body: { symbol: string; action: GameAction; quantity: string; idempotency_key?: string }) =>
    request<PortfolioExtended>('/api/game/trade/buy', { method: 'POST', body }),
  sellStock: (body: { symbol: string; action: GameAction; quantity: string; idempotency_key?: string }) =>
    request<PortfolioExtended>('/api/game/trade/sell', { method: 'POST', body }),
  getGameTrades: (limit = 50) =>
    request<GameTrade[]>(`/api/game/trades${qs({ limit })}`),
  getWatchlist: () => request<WatchlistItem[]>('/api/game/watchlist'),
  addToWatchlist: (body: { symbol: string }) =>
    request<WatchlistItem>('/api/game/watchlist', { method: 'POST', body }),
  removeFromWatchlist: (symbol: string) =>
    request<{ ok: boolean; symbol: string }>(`/api/game/watchlist/${symbol}`, { method: 'DELETE' }),
  getMarketSymbols: () => request<MarketSearchResult[]>('/api/game/market/symbols'),
  searchMarketSymbols: (q: string) =>
    request<MarketSearchResult[]>(`/api/game/market/search${qs({ q })}`),
  getMarketQuotes: (symbols?: string[]) =>
    request<MarketQuote[]>(`/api/game/market/quotes${qs({ symbols: symbols?.join(',') })}`),
  resetGame: (body: { confirm: boolean }) =>
    request<PortfolioExtended>('/api/game/reset', { method: 'POST', body }),
  gameChat: (body: GameChatRequest) =>
    request<GameChatResponse>('/api/game/chat', { method: 'POST', body }),
  gameTranslate: (body: GameTranslateRequest) =>
    request<GameTranslateResponse>('/api/game/chat/translate', { method: 'POST', body }),

  /* ---------------- Ported Invest & Learn curriculum / portfolio plan / guided chat ---------------- */
  getMarketSearchItems: (q = '') =>
    request<{ items: MarketSearchItem[] }>(`/api/game/market/search${qs({ q, as_items: 'true' })}`),
  getMarketQuoteItem: (symbol: string) =>
    request<MarketQuoteItem>(`/api/game/market/quote${qs({ symbol })}`),
  getPlanAwarePortfolio: () =>
    request<{
      cash: string; total_value: string; realized_pnl: string;
      initialized_from_plan_amount: string; acknowledged_plan_amount: string;
      acknowledged_plan_version: number; current_plan_amount: string;
      plan_change_detected: boolean; reset_count: number; is_virtual: true;
      holdings: Array<{ symbol: string; quantity: number; avg_price: number; current_price: number }>;
    }>('/api/game/portfolio'),
  keepExistingPortfolio: () =>
    request<{ portfolio: Record<string, unknown>; is_virtual: true }>(
      '/api/game/portfolio/keep-existing', { method: 'POST', body: {} },
    ),
  resetPortfolio: (confirm = true, reason = 'plan_change_reset') =>
    request<{ portfolio: Record<string, unknown>; is_virtual: true }>(
      '/api/game/portfolio/reset', { method: 'POST', body: { confirm, reason } },
    ),
  getVirtualTrades: () =>
    request<{ items: VirtualTrade[] }>('/api/game/trades?source=virtual&as_items=true'),
  getVirtualWatchlistItems: () =>
    request<{ items: WatchlistItem[] }>('/api/game/watchlist?as_items=true'),
  getAlchemyCurriculum: () => request<AlchemyResponse>('/api/game/alchemy'),
  submitAlchemyQuiz: (lessonId: string, selectedIndex: number) =>
    request<AlchemyQuizResult>(`/api/game/alchemy/${encodeURIComponent(lessonId)}/quiz`, {
      method: 'POST', body: { selected_index: selectedIndex },
    }),
  gameChatTree: (body: GameChatTreeRequest) =>
    request<GameChatTreeResponse>('/api/game/chat', { method: 'POST', body }),
  bumpExpensePlanVersion: () =>
    request<{ expense_plan_version: number; is_virtual: boolean }>(
      '/api/game/expense-plan/version/bump', { method: 'POST', body: {} },
    ),

  /* ---------------- Mayura Assistant & Prism ---------------- */
  chat: (body: { message: string; language: LanguageCode; conversation_id?: number | string }) =>
    request<ChatResponse>('/api/ai/chat', { method: 'POST', body }),
  getConversations: () => request<{ items: Conversation[] }>('/api/ai/conversations'),
  getConversation: (id: number | string) =>
    request<ConversationDetail>(`/api/ai/conversations/${id}`),
  deleteConversation: (id: number | string) =>
    request<OkResponse>(`/api/ai/conversations/${id}`, { method: 'DELETE' }),
  translate: (body: {
    input: string;
    source_language_code: string;
    target_language_code: string;
    mode?: string;
  }) => request<TranslateResponse>('/api/ai/translate', { method: 'POST', body }),
  prismClassify: (body: {
    kind: PrismKind;
    text?: string;
    state?: Record<string, unknown>;
  }) => request<PrismResponse>('/api/ai/prism/classify', { method: 'POST', body }),

  /* ---------------- Machine Learning ---------------- */
  getSpendingClusters: () => request<SpendingClusters>('/api/ml/spending-clusters'),
  getSpendingTrend: () => request<SpendingTrend>('/api/ml/spending-trend'),
  getMLModel: () => request<MLModelInfo>('/api/ml/model'),
  trainMLModel: () => request<MLModelInfo>('/api/ml/train', { method: 'POST', body: {} }),
  deleteMLModel: () => request<{ ok: boolean; removed: boolean }>('/api/ml/model', { method: 'DELETE' }),

  /* ---------------- Reports ---------------- */
  getMonthlyReport: (month: string) =>
    request<MonthlyReport>(`/api/reports/monthly${qs({ month })}`),
  downloadExport: async (format: 'csv' | 'json'): Promise<void> => {
    const response = await request<Response>(`/api/reports/export${qs({ format })}`, {
      rawResponse: true,
    });
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `kanjoos-export.${format}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },

  /* ---------------- Settings & Notifications ---------------- */
  getSettings: () => request<Settings>('/api/settings'),
  updateSettings: (body: Partial<Settings>) =>
    request<Settings>('/api/settings', { method: 'PATCH', body }),
  getNotifications: () => request<{ items: Notification[] } | Notification[]>('/api/notifications'),
  markNotificationRead: (id: number | string) =>
    request<OkResponse>(`/api/notifications/${id}/read`, { method: 'PATCH' }),
  markAllNotificationsRead: () => request<OkResponse>('/api/notifications/read-all', { method: 'POST' }),

  /* ---------------- Demo & Account ---------------- */
  resetDemo: () => request<DemoResetResponse>('/api/demo/reset', { method: 'POST', body: {} }),
  deleteAccount: (password: string) =>
    request<OkResponse>('/api/account', { method: 'DELETE', body: { password } }),
};

export function notificationItems(
  payload: { items: Notification[] } | Notification[] | undefined,
): Notification[] {
  if (!payload) return [];
  return Array.isArray(payload) ? payload : payload.items ?? [];
}
