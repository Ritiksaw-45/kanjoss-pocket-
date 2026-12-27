import type {
  AuthResponse,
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
} from '../types';

// Empty string means same-origin (/api/...), which works with the Vite dev proxy,
// FastAPI standalone serving, and the nginx reverse proxy in Docker.
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '';
export const TOKEN_KEY = 'kanjoos_access_token';

export class ApiError extends Error {
  status: number;
  detail: unknown;

  constructor(status: number, message: string, detail?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

type UnauthorizedHandler = () => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler;
}

function isExpiredJwt(token: string): boolean {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return false; // opaque test/dev token
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))) as { exp?: number };
    return typeof payload.exp === 'number' && payload.exp <= Math.floor(Date.now() / 1000);
  } catch {
    return true; // malformed token should never be sent
  }
}

export function getToken(): string | null {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    if (token && isExpiredJwt(token)) {
      localStorage.removeItem(TOKEN_KEY);
      return null;
    }
    return token;
  } catch {
    return null;
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // storage unavailable
  }
}

function extractDetail(payload: unknown): string {
  if (typeof payload === 'string') return payload;
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (typeof obj.detail === 'string') return obj.detail;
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

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  skipUnauthorizedRedirect?: boolean;
  rawResponse?: boolean;
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers = new Headers();
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });

  if (response.status === 401) {
    let detail: unknown = null;
    try {
      const text = await response.text();
      try {
        detail = text ? JSON.parse(text) : null;
      } catch {
        detail = text;
      }
    } catch {
      detail = null;
    }
    const message = extractDetail(detail);
    const hadToken = Boolean(token);
    if (hadToken) setToken(null);
    if (hadToken && !options.skipUnauthorizedRedirect) unauthorizedHandler?.();
    throw new ApiError(
      401,
      message === 'Request failed. Please try again.' ? 'Your session has expired. Please log in again.' : message,
      detail,
    );
  }

  if (!response.ok) {
    let detail: unknown = null;
    try {
      const text = await response.text();
      try {
        detail = text ? JSON.parse(text) : null;
      } catch {
        detail = text;
      }
    } catch {
      detail = null;
    }
    throw new ApiError(response.status, extractDetail(detail), detail);
  }

  if (options.rawResponse) return response as unknown as T;
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as T;
  }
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
export const api = {
  register: (body: { name: string; email: string; password: string }) =>
    request<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body,
      skipUnauthorizedRedirect: true,
    }),

  login: (body: { email: string; password: string; mfa_code?: string }) =>
    request<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body,
      skipUnauthorizedRedirect: true,
    }),

  demoLogin: () =>
    request<AuthResponse>('/api/auth/demo', { method: 'POST', body: {}, skipUnauthorizedRedirect: true }),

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
  getMyQR: () => request<QRPayloadResponse>('/api/payments/qr/me'),
  generateMyQR: () => request<QRPayloadResponse>('/api/payments/qr/generate', { method: 'POST', body: {} }),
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
