import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';

export type Language = 'id' | 'en';
export type Localized = { id: string; en: string };
export const copy = (id: string, en: string): Localized => ({ id, en });

type I18nValue = {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (id: string, en: string) => string;
  local: (value: Localized) => string;
  number: (value: number) => string;
};

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(() => {
    try {
      return localStorage.getItem('lazystudy.language') === 'en' ? 'en' : 'id';
    } catch {
      return 'id';
    }
  });

  useEffect(() => {
    document.documentElement.lang = language;
    document.title =
      language === 'id'
        ? 'LazyStudy — belajar dengan tenang'
        : 'LazyStudy — room to learn';
    try {
      localStorage.setItem('lazystudy.language', language);
    } catch {
      /* Session-only in private storage. */
    }
  }, [language]);

  return (
    <I18nContext.Provider
      value={{
        language,
        setLanguage,
        t: (id, en) => (language === 'id' ? id : en),
        local: (value) => value[language],
        number: (value) =>
          new Intl.NumberFormat(language === 'id' ? 'id-ID' : 'en-GB').format(
            value,
          ),
      }}
    >
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  const context = useContext(I18nContext);
  if (!context) throw new Error('useI18n must be used inside I18nProvider');
  return context;
}
