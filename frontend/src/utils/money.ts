/**
 * Decimal-safe money helpers. All API amounts are strings with two decimals.
 * Arithmetic uses BigInt paise (1/100 of a rupee) so floating point never leaks in.
 */

export type MoneyLike = string | number | bigint | null | undefined;

const DECIMAL_RE = /^([+-]?)(\d*)(?:\.(\d*))?$/;

/** Parse a decimal string/number into integer paise, rounding half away from zero. */
export function toMinor(value: MoneyLike): bigint {
  if (value === null || value === undefined || value === '') return 0n;
  if (typeof value === 'bigint') return value * 100n;
  const raw = String(value).trim();
  if (!raw || raw.toLowerCase() === 'nan' || raw.toLowerCase() === 'infinity') return 0n;
  const match = DECIMAL_RE.exec(raw);
  if (!match) return 0n;
  const [, sign, whole = '0', fraction = ''] = match;
  const intPart = BigInt(whole || '0');
  const padded = (fraction + '000').slice(0, 3);
  let minor = intPart * 100n + BigInt(padded.slice(0, 2));
  if (Number(padded[2]) >= 5) minor += 1n;
  return sign === '-' ? -minor : minor;
}

export function fromMinor(minor: bigint): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const whole = abs / 100n;
  const frac = abs % 100n;
  return `${negative ? '-' : ''}${whole.toString()}.${frac.toString().padStart(2, '0')}`;
}

export function addMoney(...values: MoneyLike[]): string {
  return fromMinor(values.reduce<bigint>((acc, v) => acc + toMinor(v), 0n));
}

export function subMoney(a: MoneyLike, b: MoneyLike): string {
  return fromMinor(toMinor(a) - toMinor(b));
}

export function mulMoney(a: MoneyLike, factor: number): string {
  // Factor is converted via a fixed-point integer (1e6) to stay deterministic.
  const scaled = Math.round(factor * 1_000_000);
  const product = toMinor(a) * BigInt(scaled);
  const negative = product < 0n;
  const abs = negative ? -product : product;
  const rounded = (abs + 500_000n) / 1_000_000n;
  return fromMinor(negative ? -rounded : rounded);
}

export function compareMoney(a: MoneyLike, b: MoneyLike): number {
  const x = toMinor(a);
  const y = toMinor(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

export function sumMoney(values: MoneyLike[]): string {
  return addMoney(...values);
}

export function absMoney(value: MoneyLike): string {
  return fromMinor(toMinor(value) < 0n ? -toMinor(value) : toMinor(value));
}

function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const lastThree = digits.slice(-3);
  const rest = digits.slice(0, -3);
  const pairs: string[] = [];
  for (let i = rest.length; i > 0; i -= 2) {
    pairs.unshift(rest.slice(Math.max(0, i - 2), i));
  }
  return `${pairs.join(',')},${lastThree}`;
}

/** Format a decimal string into Indian Rupee notation without float conversion. */
export function formatINR(value: MoneyLike, options?: { sign?: boolean; decimals?: boolean }): string {
  const minor = toMinor(value);
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const whole = (abs / 100n).toString();
  const frac = (abs % 100n).toString().padStart(2, '0');
  const prefix = negative ? '-₹' : '₹';
  const signPrefix = !negative && options?.sign ? '+' : '';
  return `${signPrefix}${prefix}${groupIndian(whole)}${options?.decimals === false && frac === '00' ? '' : `.${frac}`}`;
}

export function formatAmount(value: MoneyLike): string {
  const minor = toMinor(value);
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const whole = (abs / 100n).toString();
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${groupIndian(whole)}.${frac}`;
}

export function percent(value: number | string | null | undefined, digits = 1): string {
  const num = typeof value === 'number' ? value : Number(value ?? 0);
  if (!Number.isFinite(num)) return '0%';
  return `${num.toFixed(digits)}%`;
}

export function numeric(value: MoneyLike): number {
  return Number(fromMinor(toMinor(value)));
}

/* ---------- Date helpers ---------- */

export function todayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function currentMonth(): string {
  return todayISO().slice(0, 7);
}

export function formatDate(
  value: string | null | undefined,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' },
): string {
  if (!value) return '—';
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-IN', options).format(date);
}

export function formatDateTime(value: string | null | undefined): string {
  return formatDate(value, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatMonth(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(`${value.slice(0, 7)}-01T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' }).format(date);
}

export function monthOptions(count = 12, anchorMonth = currentMonth()): string[] {
  const [y, m] = anchorMonth.split('-').map(Number);
  const options: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const date = new Date(y, (m || 1) - 1 - i, 1);
    options.push(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`);
  }
  return options;
}

export function daysUntil(dateStr: string, from = todayISO()): number {
  const target = Date.parse(`${dateStr.slice(0, 10)}T00:00:00`);
  const base = Date.parse(`${from}T00:00:00`);
  if (Number.isNaN(target) || Number.isNaN(base)) return 0;
  return Math.round((target - base) / 86_400_000);
}

export function isDueSoon(dateStr: string, withinDays = 7): boolean {
  const days = daysUntil(dateStr);
  return days >= 0 && days <= withinDays;
}

export function monthGrid(year: number, monthIndex: number): Array<string | null> {
  const firstDay = new Date(year, monthIndex, 1).getDay();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const cells: Array<string | null> = [];
  for (let i = 0; i < firstDay; i += 1) cells.push(null);
  for (let d = 1; d <= daysInMonth; d += 1) {
    cells.push(`${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  }
  return cells;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'Something went wrong. Please try again.';
}

/** Render-safe description of Sarvam fallback errors, which arrive as `{code, message}` objects. */
export function describeApiError(error: unknown): string | null {
  if (!error) return null;
  if (typeof error === 'string') return error;
  if (typeof error === 'object' && 'message' in error) {
    const info = error as { message?: unknown; code?: unknown };
    if (typeof info.message === 'string' && info.message.trim()) {
      return typeof info.code === 'string' && info.code
        ? `${info.message} (${info.code})`
        : info.message;
    }
    if (typeof info.code === 'string') return info.code;
  }
  return 'AI service unavailable; showing a labelled fallback.';
}
