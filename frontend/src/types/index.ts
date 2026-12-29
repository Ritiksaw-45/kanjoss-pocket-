export type Money = string;

export type LanguageCode =
  | 'en-IN'
  | 'hi-IN'
  | 'mr-IN'
  | 'bn-IN'
  | 'ta-IN'
  | 'te-IN'
  | 'gu-IN'
  | 'kn-IN'
  | 'ml-IN'
  | 'pa-IN'
  | 'od-IN';

export type TransactionType = 'income' | 'expense';
export type TransactionSort = 'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc';
export type PaymentStatus = 'planned' | 'paid';
export type PaymentFrequency = 'one_time' | 'weekly' | 'monthly';
export type Difficulty = 'beginner' | 'intermediate' | 'advanced';
export type ScenarioDecision = 'pay' | 'skip' | 'reduce';
export type PrismKind = 'expense_category' | 'budget_status' | 'game_outcome' | 'intent';

export type PrimaryMethod = 'phone_otp' | 'password';
export type SessionScope = 'full' | 'recovery_restricted';
export type StepUpFactor = 'phone_otp' | 'totp' | 'verified_email';
export type PhoneOtpPurpose = 'login' | 'register';

export interface User {
  id: number | string;
  /** Immutable account UUID. */
  public_id?: string;
  name: string;
  /** Legacy field only; auth/security APIs never return full email addresses. */
  email?: string;
  phone_masked?: string | null;
  phone_verified?: boolean;
  email_masked?: string | null;
  email_verified?: boolean;
  is_demo: boolean;
  created_at: string;
  primary_method?: PrimaryMethod;
}

export interface AuthResponse {
  access_token: string;
  token_type?: string;
  csrf_token?: string;
  session_scope?: SessionScope;
  user: User;
}

export interface RefreshResponse {
  access_token: string;
  csrf_token?: string;
  user: User;
  session_scope?: SessionScope;
}

export interface PhoneOtpChallenge {
  challenge_ref: string;
  expires_in: number;
  resend_after: number;
  delivery: 'sent' | 'mock';
  mock_provider?: boolean;
  dev_otp?: string;
}

export interface RecoveryStartResponse {
  status: 'accepted';
  challenge_ref?: string;
  masked_email?: string;
  expires_in?: number;
  resend_after?: number;
  delivery?: 'sent' | 'mock';
  mock_provider?: boolean;
  dev_otp?: string;
}

export interface StepUpStartResponse {
  factor: StepUpFactor;
  challenge_ref?: string;
  requires_code?: boolean;
  expires_in?: number;
  resend_after?: number;
  delivery?: 'sent' | 'mock';
  mock_provider?: boolean;
  dev_otp?: string;
}

export interface StepUpVerifyResponse {
  ok: boolean;
  session_scope: 'full';
  user: User;
}

export interface PhoneChangeRequestResponse {
  challenge_ref: string;
  new_phone_masked: string;
  waiting_until?: string | null;
  expires_in: number;
  resend_after: number;
  delivery?: 'sent' | 'mock';
  mock_provider?: boolean;
  dev_otp?: string;
}

export interface PhoneChangeConfirmResponse {
  ok: boolean;
  phone: { masked: string; verified: true };
  account_uuid: string;
  revoked_sessions: number;
  access_token: string;
  csrf_token?: string;
  session_scope?: SessionScope;
  user: User;
}

export interface EmailRequestResponse {
  challenge_ref: string;
  masked_email: string;
  expires_in: number;
  resend_after: number;
  delivery?: 'sent' | 'mock';
  mock_provider?: boolean;
  dev_otp?: string;
}

export interface EmailVerifyResponse {
  ok: boolean;
  email: { masked: string; verified: true };
}

export interface AuthEvent {
  id: number | string;
  event_type: string;
  outcome: string;
  created_at: string;
  details?: Record<string, unknown> | string | null;
}

export interface ContactChange {
  id: number | string;
  kind: string;
  status: string;
  created_at: string;
}

export interface AuthSession {
  jti: string;
  created_at: string;
  last_seen_at?: string | null;
  expires_at: string;
  device_label?: string;
  current: boolean;
  session_scope?: SessionScope;
}

export interface AuthAlert {
  id: number | string;
  alert_type: string;
  severity: string;
  message: string;
  created_at: string;
}

export interface SecurityOverview {
  account_uuid: string;
  phone: { masked: string; verified: boolean; country_code?: string; id?: number | string } | null;
  email: { masked: string; verified: boolean; id?: number | string; email_id?: number | string } | null;
  primary_method: PrimaryMethod | string;
  recovery_methods: string[];
  step_up_required: boolean;
  recent_events: AuthEvent[];
  recent_contact_changes: ContactChange[];
  sessions: AuthSession[];
  alerts: AuthAlert[];
}

export interface SessionsResponse {
  items: AuthSession[];
}

export interface LogoutAllResponse {
  ok: boolean;
  revoked_sessions: number;
}

export interface OkResponse {
  ok: boolean;
  message?: string;
}

export interface DemoResetResponse extends OkResponse {
  user: User;
  message: string;
}

export interface Transaction {
  id: number;
  amount: Money;
  type: TransactionType;
  category: string;
  date: string;
  description: string;
  payment_method: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface TransactionInput {
  amount: Money;
  type: TransactionType;
  category: string;
  date?: string;
  description: string;
  payment_method?: string;
  notes?: string;
}

export interface WalletHistoryResponse {
  items: Transaction[];
  total: number;
  summary: { income: Money; expense: Money };
}

export interface WalletSummary {
  starting_balance: Money;
  total_income: Money;
  total_expenses: Money;
  balance: Money;
  transaction_count?: number;
  currency?: string;
  recent_transactions?: Transaction[];
}

export interface CategoryBudget {
  category: string;
  limit: Money;
  spent: Money;
  remaining: Money;
}

export interface Budget {
  id: number;
  period: 'monthly' | 'weekly';
  period_start: string;
  period_end: string;
  limit: Money;
  spent: Money;
  remaining: Money;
  utilization_pct: number;
  configured: boolean;
  by_category: CategoryBudget[];
}

export interface BudgetsResponse {
  budgets: Budget[];
  active: Budget | null;
  previous: Budget | null;
  comparison: { current_spent: Money; previous_spent: Money; change_pct: number };
}

export interface BudgetInput {
  period: 'monthly' | 'weekly';
  period_start: string;
  total_limit: Money;
  category_limits?: Record<string, Money>;
}

export interface Payment {
  id: number;
  title: string;
  amount: Money;
  category: string;
  due_date: string;
  frequency: PaymentFrequency;
  description: string | null;
  status: PaymentStatus;
  paid_at: string | null;
  linked_transaction_id: number | null;
  created_at: string;
}

export interface PaymentInput {
  title: string;
  amount: Money;
  category: string;
  due_date: string;
  frequency?: PaymentFrequency;
  description?: string;
}

export interface PaymentsResponse {
  items: Payment[];
  summary: {
    unpaid_total: Money;
    paid_total: Money;
    due_soon_total: Money;
    count_unpaid: number;
    count_paid: number;
    committed_reserve: Money;
  };
}

export interface MarkPaidResponse {
  payment: Payment;
  transaction_created: boolean;
  transaction: Transaction | null;
  reserve_released: Money;
}

export interface PocketStrengthDimension {
  key: string;
  label: string;
  score: number;
  weight: number;
  explanation: string;
}

export interface PocketStrength {
  score: number;
  grade: string;
  dimensions: PocketStrengthDimension[];
  insights: string[];
  updated_at?: string;
  metrics?: Record<string, string | number | boolean | null>;
}

export interface PocketStrengthBreakdown extends PocketStrength {
  weights_documented: string | Record<string, number> | string[];
  history: Array<{ date: string; score: number }>;
}

export interface CalculationStep {
  label: string;
  value: Money;
}

export interface RemainingMoney {
  wallet_balance: Money;
  unpaid_planned_payments: Money;
  reserved_for_payments: Money;
  remaining_budget: Money;
  available_after_commitments: Money;
  days_left: number;
  daily_allowance: Money;
  weekly_allowance: Money;
  warnings: string[];
  calculation_steps: CalculationStep[];
}

export interface WhatIfResponse {
  baseline: RemainingMoney;
  scenario: RemainingMoney;
  difference: {
    wallet_balance_delta: Money;
    budget_remaining_delta: Money;
    daily_allowance_delta: Money;
  };
  is_hypothetical: true;
}

export interface CategorySpend {
  category: string;
  amount: Money;
  pct: number;
}

export interface MonthlyFlow {
  month: string;
  income: Money;
  expenses: Money;
}

export interface SpendingAnalytics {
  by_category: CategorySpend[];
  monthly: MonthlyFlow[];
  transaction_count: number;
}

export interface MarketSample {
  symbol: string;
  change_pct: number;
  is_sample: boolean;
  delayed: boolean;
  data_source: string;
}

export interface InvestLearnSummary {
  virtual_balance: Money;
  learning_progress_pct: number;
  completed_lessons: number;
  total_lessons: number;
  quiz_average: number;
  market_sample: MarketSample;
}

export interface Notification {
  id: number;
  title: string;
  message: string;
  type?: string;
  is_read: boolean;
  created_at: string;
}

export interface DashboardResponse {
  wallet: WalletSummary;
  budget: Budget;
  remaining_money: RemainingMoney;
  pocket_strength: PocketStrength;
  spending_analytics: SpendingAnalytics;
  invest_learn: InvestLearnSummary;
  notifications: Notification[];
}

export interface ClusterPoint {
  amount: Money;
  gap_days: number | null;
  cluster: number | string;
  category?: string;
  description: string;
  date: string;
}

export interface MLModelMetrics {
  clusters_selected?: number;
  silhouette_score?: number;
  trend_r2?: number | null;
  trend_adjusted_r2?: number | null;
  trend_direction?: string;
  category_accuracy?: number | null;
  category_model_available?: boolean;
}

export interface MLModelInfo {
  status: 'ready' | 'not_trained' | 'insufficient_data';
  model_version: string;
  trained_at: string | null;
  training_hash: string | null;
  sample_size: number;
  current_expense_count?: number;
  minimum_required: number;
  stale: boolean;
  needs_retraining: boolean;
  metrics: MLModelMetrics;
  category_model?: {
    available: boolean;
    reason?: string;
    sample_size?: number;
    cross_val_accuracy?: number;
    cv_folds?: number;
    classes?: string[];
    limitations?: string;
  };
  features_used: string[];
  preprocessing?: string;
  explanation?: string;
  limitations: string;
}

export interface SpendingClusters {
  status: 'ready' | 'insufficient_data';
  sample_size: number;
  clusters: Array<{
    id?: number;
    label: string;
    count: number;
    avg_amount: Money;
    dominant_recorded_category?: string;
    features: Record<string, number | string> | string[];
  }>;
  points: ClusterPoint[];
  silhouette_score: number | null;
  model_version?: string;
  trained_at?: string | null;
  stale?: boolean;
  needs_retraining?: boolean;
  explanation: string;
  limitations: string;
}

export interface SpendingTrend {
  status: 'ready' | 'insufficient_data';
  points: Array<{ date: string; spent: Money; best_fit?: Money }>;
  slope: number | null;
  direction: string;
  r2: number | null;
  adjusted_r2?: number | null;
  residual_std_error?: number;
  model_version?: string;
  trained_at?: string | null;
  stale?: boolean;
  needs_retraining?: boolean;
  explanation: string;
  limitations: string;
}

export interface SavingsProgress {
  total_target?: Money;
  total_saved?: Money;
  progress_pct?: number;
  goals?: Goal[];
  [key: string]: unknown;
}

export interface DashboardAnalyticsResponse {
  spending_analytics: SpendingAnalytics;
  monthly_comparison: MonthlyFlow[];
  pocket_strength: PocketStrength;
  clusters: SpendingClusters;
  trend: SpendingTrend;
  savings_progress: SavingsProgress;
}

export interface Goal {
  id: number;
  name: string;
  target_amount: Money;
  current_saved: Money;
  target_date: string | null;
  description: string | null;
  progress_pct: number;
  remaining_amount: Money;
  created_at: string;
}

export interface SavingsGoalsResponse {
  items: Goal[];
  total_target: Money;
  total_saved: Money;
}

export interface GoalInput {
  name: string;
  target_amount: Money;
  current_saved?: Money;
  target_date?: string;
  description?: string;
}

export interface Contribution {
  id: number;
  goal_id?: number;
  amount: Money;
  note?: string | null;
  created_at: string;
}

export interface GoalSimulation {
  is_hypothetical: true;
  projected_amount: Money;
  progress_pct: number;
  months_to_target: number | null;
}

export interface MarketPoint {
  date: string;
  open: Money | number;
  high: Money | number;
  low: Money | number;
  close: Money | number;
  volume: number;
}

export interface MarketData {
  symbol: string;
  name: string;
  currency: string;
  data_source: string;
  last_updated: string;
  delayed: true;
  is_sample: boolean;
  points: MarketPoint[];
  change_pct: number;
  high: Money | number;
  low: Money | number;
  avg_volume: number;
  explanation: string;
}

export interface Holding {
  symbol: string;
  quantity: number;
  avg_price: Money | number;
  current_price: Money | number;
  value: Money | number;
}

export interface Portfolio {
  cash: Money | number;
  virtual_balance: Money | number;
  holdings: Holding[];
  total_value: Money | number;
  total_invested: Money | number;
  pnl: Money | number;
  is_virtual: true;
}

export interface GameScenario {
  id: number | string;
  title: string;
  category: string;
  amount: Money | number;
  essential: boolean;
  description: string;
}

export interface GameDecision {
  scenario_id?: number | string;
  decision?: ScenarioDecision;
  custom_amount?: Money | number;
  [key: string]: unknown;
}

export interface GameSession {
  id: number | string;
  difficulty: Difficulty;
  starting_allowance: Money | number;
  remaining_balance: Money | number;
  spent: Money | number;
  scenarios: GameScenario[];
  decisions: GameDecision[];
  status: 'active' | 'completed';
  created_at: string;
}

export interface ScenarioFeedback {
  classification: string;
  probabilities?: Record<string, number>;
  educational_message: string;
  source?: string;
}

export interface ScenarioResponse {
  session: GameSession;
  feedback: ScenarioFeedback;
}

export interface Lesson {
  id: number | string;
  title: string;
  topic: string;
  summary: string;
  content: string;
  chart_points: Array<number | { date: string; close: Money | number }>;
  caution: string;
}

export interface Quiz {
  id: number | string;
  question: string;
  options: string[];
  topic: string;
}

export interface QuizAttemptResponse {
  correct: boolean;
  correct_index: number;
  explanation: string;
  progress_pct: number;
}

/** Structured error returned by Sarvam fallbacks (never a secret or raw response body). */
export interface ApiErrorInfo {
  code: string;
  message: string;
}

export type ApiError = ApiErrorInfo | string | null | undefined;

export interface ChatTranslation {
  applied: boolean;
  direction?: string | null;
  model?: string | null;
  error?: ApiError;
  incoming?: { applied: boolean; direction: string | null; model: string | null; error: ApiError };
  outgoing?: { applied: boolean; direction: string | null; model: string | null; error: ApiError };
}

export interface ChatMessage {
  id?: number | string;
  role: 'user' | 'assistant';
  content: string;
  created_at?: string;
}

export interface ChatResponse {
  conversation_id: number | string;
  user_message: string;
  assistant_message: string;
  language: LanguageCode;
  source_language: LanguageCode | string;
  detected_language: LanguageCode | string;
  intent: string;
  translation: ChatTranslation;
  generation_source?: string;
  generation_error?: ApiError | null;
  computed_facts: Record<string, unknown>;
  created_at: string;
}

export interface Conversation {
  id: number | string;
  title: string;
  created_at: string;
}

export interface ConversationDetail {
  id: number | string;
  messages: ChatMessage[];
}

export interface TranslateResponse {
  translated_text: string;
  source_language_code: string;
  target_language_code: string;
  model: string;
  error?: ApiError;
}

export interface PrismResponse {
  kind: PrismKind;
  predicted: string;
  probabilities: Record<string, number>;
  confidence: number;
  requires_confirmation: boolean;
  source: 'sarvam-prism' | 'user_trained_classifier' | 'deterministic_fallback';
  error?: ApiError;
}

export interface Settings {
  language: LanguageCode;
  email_notifications: boolean;
  payment_reminders: boolean;
  budget_alerts: boolean;
  monthly_summary: boolean;
  starting_balance: Money;
}

export interface MonthlyReport {
  month: string;
  income: Money;
  expenses: Money;
  net: Money;
  budget_limit: Money;
  utilization_pct: number;
  category_breakdown: CategorySpend[];
  payment_summary: Record<string, Money | number>;
  goal_progress: SavingsProgress;
  insights: string[];
}
// ---- QR / P2P payments (simulated, contract-matched) ----
export type PaymentDirection = 'sent' | 'received';
export type PaymentRecordStatus = 'pending' | 'completed' | 'failed' | 'expired' | 'requested' | 'cancelled';
export type PaymentMode = 'qr' | 'phone' | 'request' | 'manual' | string;

export interface PaymentIdentity {
  id?: number | string;
  full_name: string;
  verified_phone_masked: string;
  payment_identity?: string;
}

export interface QRPayloadResponse {
  token: string;
  version: number;
  expires_at: string;
  payload: string;
  public_path?: string;
  share_url?: string;
  qr_data_url: string;
  is_simulated: boolean;
  profile_balance: Money;
}

export interface QRScanResponse {
  valid: boolean;
  reason?: string;
  receiver?: PaymentIdentity;
  expires_at?: string;
  is_simulated?: boolean;
  token?: string;
  qr_token_id?: number | string;
}

export interface PaymentLookupResponse {
  found: boolean;
  user?: PaymentIdentity;
}

export interface PaymentMeResponse {
  user_id: number | string;
  virtual_balance: Money;
  is_simulated: boolean;
  payment_identity: string;
}

export interface PaymentInitiateRequest {
  receiver_id: number | string;
  amount: Money;
  description?: string;
  idempotency_key?: string;
  qr_token_id?: number | string;
}

export interface PaymentInitiateResponse {
  transaction_id: number | string;
  reference: string;
  receiver: PaymentIdentity;
  amount: Money;
  description?: string | null;
  mode: PaymentMode;
  status: PaymentRecordStatus;
  requires_confirmation: boolean;
}

export interface PaymentReceipt {
  transaction_id?: number | string;
  reference: string;
  status: PaymentRecordStatus;
  mode?: PaymentMode;
  amount: Money;
  description?: string | null;
  sender_name?: string;
  receiver_name?: string;
  sender_phone_masked?: string;
  receiver_phone_masked?: string;
  created_at?: string;
  date_time?: string;
  sender_balance_after?: Money;
  receiver_balance_after?: Money;
  linked_transaction_ids?: Array<number | string>;
  [key: string]: unknown;
}

export interface PaymentConfirmResponse {
  transaction_id: number | string;
  reference: string;
  status: PaymentRecordStatus;
  mode: PaymentMode;
  amount: Money;
  sender_balance_after: Money;
  receiver_balance_after: Money;
  linked_transaction_ids: Array<number | string>;
  receipt: PaymentReceipt;
}

export interface PaymentHistoryItem {
  id: number | string;
  reference: string;
  direction: PaymentDirection;
  counterparty_name: string;
  amount: Money;
  description?: string | null;
  status: PaymentRecordStatus;
  mode: PaymentMode;
  created_at: string;
}

export interface PaymentHistoryResponse {
  items: PaymentHistoryItem[];
  total: number;
}

export interface PaymentRequestRecord {
  id: number | string;
  status: PaymentRecordStatus | string;
  amount: Money;
  description?: string | null;
  requester_id?: number | string;
  receiver_id?: number | string;
  requester_name?: string;
  receiver_name?: string;
  created_at?: string;
}

export interface PaymentRequestListItem {
  id: number | string;
  direction: 'incoming' | 'outgoing';
  counterparty_name: string;
  amount: Money;
  description?: string | null;
  status: string;
  mode: PaymentMode;
  requester_id: number | string;
  receiver_id: number | string;
  created_at: string;
  responded_at?: string | null;
}

export interface PaymentRequestsResponse {
  items: PaymentRequestListItem[];
  total: number;
}

export interface DemoAccount {
  label: string;
  email: string;
  password: string;
  token?: string;
  virtual_balance: Money;
}

export interface DemoAccountsResponse {
  accounts: DemoAccount[];
  note?: string;
}

// ---- Virtual stock trading game (educational, no real money) ----
export type GameAction = 'buy' | 'sell';

export interface GameAccount {
  user_id: number;
  cash: Money;
  starting_balance: Money;
  remaining_money_at_init: Money;
  expense_plan_version: number;
  game_initialized: boolean;
  initialized_at: string | null;
  last_plan_check: string | null;
  is_active: boolean;
  available_after_commitments?: Money;
}

export interface GameAccountInitRequest {
  force_reinit?: boolean;
}

export interface ExpensePlanCheck {
  plan_changed: boolean;
  current_available: Money;
  game_balance_at_init: Money;
  expense_plan_version: number;
  last_plan_version_seen: number;
  message: string | null;
}

export interface GameHolding {
  id: number;
  symbol: string;
  quantity: Money;
  avg_price: Money;
  current_price: Money;
  invested: Money;
  current_value: Money;
  unrealized_pnl: Money;
  unrealized_pnl_pct: number;
  price_date?: string | null;
  price_is_sample?: boolean;
  price_error?: string | null;
}

export interface GameTrade {
  id: number;
  reference: string;
  symbol: string;
  action: GameAction;
  quantity: Money;
  price: Money;
  total: Money;
  realized_pnl?: Money;
  executed_at: string;
}

export interface WatchlistItem {
  id: number;
  symbol: string;
  added_at: string;
}

export interface GameSnapshot {
  snapshot_date: string;
  total_value: Money;
  cash: Money;
  invested: Money;
  unrealized_pnl: Money;
  realized_pnl: Money;
}

export interface PortfolioExtended {
  cash: Money;
  starting_balance: Money;
  total_value: Money;
  total_invested: Money;
  cash_available: Money;
  unrealized_pnl: Money;
  realized_pnl: Money;
  total_pnl: Money;
  total_pnl_pct: number;
  holdings: GameHolding[];
  recent_trades: GameTrade[];
  is_virtual: true;
}

export interface MarketSearchResult {
  symbol: string;
  name: string;
  exchange: string;
  currency: string;
}

export interface MarketQuote {
  symbol: string;
  name: string;
  exchange: string;
  currency: string;
  price: Money | null;
  previous_close: Money | null;
  change: Money | null;
  change_pct: number | null;
  as_of: string | null;
  delayed: boolean;
  is_sample: boolean;
  data_source: string | null;
  data_error: string | null;
}

export interface GameChatRequest {
  message: string;
  language: LanguageCode;
  conversation_id?: number | null;
}

export interface GameChatResponse {
  user_message: string;
  assistant_message: string;
  english_answer: string | null;
  language: string;
  detected_language: string;
  intent: string;
  translation: Record<string, unknown>;
  generation_source: string;
  generation_error: Record<string, unknown> | null;
  computed_facts: Record<string, unknown> | null;
  decision_tree?: Record<string, unknown> | null;
}

export interface GameTranslateRequest {
  input: string;
  source_language_code: string;
  target_language_code: string;
  mode?: string | null;
}

export interface GameTranslateResponse {
  translated_text: string | null;
  source_language_code: string;
  target_language_code: string;
  model: string | null;
  error: Record<string, unknown> | null;
  applied: boolean;
}

export interface GameResetRequest {
  confirm: boolean;
}

/* ---- Ported Invest & Learn curriculum, market search, virtual trades & guided chat ---- */

export interface AlchemyQuiz {
  question: string;
  options: string[];
  correct_index: number;
  explanation: string;
}

export interface AlchemyLesson {
  id: string;
  title: string;
  summary: string;
  concept: string;
  example?: string;
  takeaways?: string[];
  chart_points?: Array<number | { date: string; close: Money | number }>;
  caution?: string;
  quiz: AlchemyQuiz;
  completed?: boolean;
  score?: number | null;
}

export interface AlchemyLevel {
  level: number;
  title: string;
  description: string;
  unlocked: boolean;
  completed: boolean;
  lessons: AlchemyLesson[];
}

export interface AlchemyResponse {
  levels: AlchemyLevel[];
  caution: string;
}

export interface AlchemyQuizResult {
  correct: boolean;
  correct_index: number;
  explanation: string;
  lesson_id: string;
}

export interface MarketSearchItem {
  symbol: string;
  name: string;
  exchange: string;
  currency: string;
  sector: string;
  exchange_symbol: string;
}

export interface MarketQuoteItem {
  symbol: string;
  name: string;
  exchange: string;
  currency: string;
  price: number;
  prev_close: number;
  change: number;
  change_pct: number;
  delayed: boolean;
  is_sample: boolean;
  as_of: string;
  data_source: string;
  data_error: string | null;
}

export interface VirtualTrade {
  id: number;
  symbol: string;
  action: GameAction;
  quantity: number;
  price: Money;
  total_amount: Money;
  realized_pnl: Money | null;
  price_source: string;
  is_delayed: boolean;
  created_at: string;
}

export interface GameChatTreeRequest {
  message?: string;
  node_id?: string | null;
  target_language?: string;
}

export interface GameChatTreeOption {
  id: string;
  label: string;
}

export interface GameChatTreeResponse {
  mode: 'decision_tree' | 'free_form';
  node_id: string | null;
  term: string | null;
  reply: string;
  translated_reply: string | null;
  target_language: string;
  translation_error: Record<string, unknown> | string | null;
  options: GameChatTreeOption[];
  recommended_lesson: { id: string; title: string } | null;
  safety_note: string;
}
