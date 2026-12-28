import type { LanguageCode } from '../types';

export const LANGUAGES: Array<{ code: LanguageCode; label: string; native: string }> = [
  { code: 'en-IN', label: 'English', native: 'English' },
  { code: 'hi-IN', label: 'Hindi', native: 'हिन्दी' },
  { code: 'mr-IN', label: 'Marathi', native: 'मराठी' },
  { code: 'bn-IN', label: 'Bengali', native: 'বাংলা' },
  { code: 'ta-IN', label: 'Tamil', native: 'தமிழ்' },
  { code: 'te-IN', label: 'Telugu', native: 'తెలుగు' },
  { code: 'gu-IN', label: 'Gujarati', native: 'ગુજરાતી' },
  { code: 'kn-IN', label: 'Kannada', native: 'ಕನ್ನಡ' },
  { code: 'ml-IN', label: 'Malayalam', native: 'മലയാളം' },
  { code: 'pa-IN', label: 'Punjabi', native: 'ਪੰਜਾਬੀ' },
  { code: 'od-IN', label: 'Odia', native: 'ଓଡ଼ିଆ' },
];

export const CATEGORIES = [
  'Food',
  'Travel',
  'Education',
  'Shopping',
  'Entertainment',
  'Other',
] as const;

export const CHART_COLORS: Record<string, string> = {
  Food: '#FF8737',
  Travel: '#FFAA63',
  Education: '#20B879',
  Shopping: '#F4B544',
  Entertainment: '#63A4FF',
  Other: '#A5AEC5',
};

export const CHART_PALETTE = [
  '#FF8737',
  '#FFAA63',
  '#20B879',
  '#F4B544',
  '#63A4FF',
  '#A5AEC5',
  '#C792EA',
];

export const SUGGESTED_QUESTIONS = [
  'Where did most of my money go this month?',
  'How can I stay within my budget for the rest of the month?',
  'Which planned payments are coming up soon?',
  'How is my Pocket Strength score calculated?',
];

export const MARKET_SYMBOLS = ['RELIANCE', 'TCS', 'INFY', 'HDFCBANK', 'ICICIBANK'];

export const PAYMENT_METHODS = ['UPI', 'Card', 'Cash', 'Net Banking', 'Bank Transfer'];

export const LANGUAGE_STORAGE_KEY = 'kanjoos_language';

/** Cross-tab auth change signal (never carries tokens or PII). */
export const AUTH_EVENT_KEY = 'kanjoos_auth_event';

export function languageLabel(code: string): string {
  return LANGUAGES.find((l) => l.code === code)?.label ?? code;
}

export function colorForCategory(category: string, index = 0): string {
  return CHART_COLORS[category] ?? CHART_PALETTE[index % CHART_PALETTE.length];
}
