import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, hasSession } from '../services/api';
import type { LanguageCode } from '../types';
import { LANGUAGES, LANGUAGE_STORAGE_KEY } from '../utils/constants';

const VALID_LANGUAGES = new Set<string>(LANGUAGES.map((l) => l.code));

interface LanguageContextValue {
  language: LanguageCode;
  setLanguage: (code: LanguageCode) => Promise<void>;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

function storedLanguage(): LanguageCode {
  try {
    const raw = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (raw && VALID_LANGUAGES.has(raw)) return raw as LanguageCode;
  } catch {
    // ignore
  }
  return 'en-IN';
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<LanguageCode>(storedLanguage);

  useEffect(() => {
    if (!hasSession()) return;
    let active = true;
    api
      .getSettings()
      .then((settings) => {
        if (!active || !settings?.language || !VALID_LANGUAGES.has(settings.language)) return;
        setLanguageState(settings.language);
        try {
          localStorage.setItem(LANGUAGE_STORAGE_KEY, settings.language);
        } catch {
          // ignore
        }
      })
      .catch(() => {
        // Offline or unavailable settings: keep locally persisted preference.
      });
    return () => {
      active = false;
    };
  }, []);

  const setLanguage = useCallback(async (code: LanguageCode) => {
    setLanguageState(code);
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, code);
    } catch {
      // ignore
    }
    if (hasSession()) {
      try {
        await api.updateSettings({ language: code });
      } catch {
        // Local preference remains active; user sees no interruption.
      }
    }
  }, []);

  const value = useMemo(() => ({ language, setLanguage }), [language, setLanguage]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useLanguage must be used within LanguageProvider');
  return ctx;
}
