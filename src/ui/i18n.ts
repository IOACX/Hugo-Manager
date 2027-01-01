import { createContext, useContext } from 'react';

export type Locale = 'zh' | 'en';

export interface I18nContextValue {
  locale: Locale;
  isEn: boolean;
  setLocale: (next: Locale) => void;
  tr: (zh: string, en: string) => string;
}

export function detectInitialLocale(): Locale {
  try {
    const stored = localStorage.getItem('ui-language');
    if (stored === 'zh' || stored === 'en') return stored;
  } catch { /* ignore storage errors */ }
  try {
    const lang = (navigator.language || '').toLowerCase();
    if (lang.startsWith('en')) return 'en';
  } catch { /* ignore */ }
  return 'zh';
}

export function makeTr(locale: Locale) {
  return (zh: string, en: string) => (locale === 'en' ? en : zh);
}

export const I18nContext = createContext<I18nContextValue>({
  locale: 'zh',
  isEn: false,
  setLocale: () => {},
  tr: (zh: string) => zh
});

export function useI18n() {
  return useContext(I18nContext);
}
