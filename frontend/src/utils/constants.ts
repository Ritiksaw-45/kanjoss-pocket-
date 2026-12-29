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
  Food: '#0891B2',
  Travel: '#0284C7',
  Education: '#0D9488',
  Shopping: '#D97706',
  Entertainment: '#06B6D4',
  Other: '#5A8295',
};

export const CHART_PALETTE = [
  '#0891B2',
  '#0284C7',
  '#0D9488',
  '#D97706',
  '#06B6D4',
  '#5A8295',
  '#0F4C81',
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
