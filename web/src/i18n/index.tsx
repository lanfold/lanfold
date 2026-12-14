import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import en from "../../../i18n/en.json";
import th from "../../../i18n/th.json";
import { interpolate, type Lang } from "../lib/format.ts";

export type MessageKey = keyof typeof th;
const MESSAGES: Record<Lang, Record<MessageKey, string>> = { th, en };
const STORAGE_KEY = "lanfold.lang";

function initialLang(): Lang {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved === "th" || saved === "en") return saved;
  return navigator.language.toLowerCase().startsWith("th") ? "th" : "en";
}

interface I18n {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
  /** For keys that arrive from the API (message_key, label_key). */
  tDynamic: (key: string, params?: Record<string, string | number>) => string;
}

const Ctx = createContext<I18n | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((next: Lang) => {
    localStorage.setItem(STORAGE_KEY, next);
    setLangState(next);
  }, []);

  const value = useMemo<I18n>(() => {
    const dict = MESSAGES[lang];
    const tDynamic = (key: string, params?: Record<string, string | number>) =>
      Object.hasOwn(dict, key) ? interpolate(dict[key as MessageKey], params) : key;
    return {
      lang,
      setLang,
      t: (key, params) => interpolate(dict[key], params),
      tDynamic,
    };
  }, [lang, setLang]);

  return <Ctx value={value}>{children}</Ctx>;
}

export function useI18n(): I18n {
  const v = use(Ctx);
  if (!v) throw new Error("useI18n outside I18nProvider");
  return v;
}
