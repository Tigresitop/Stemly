"use client";

import { createContext, useContext, useEffect, useState } from "react";

import { en } from "./en";
import { es, type Dict } from "./es";

/** Idiomas disponibles. Para agregar uno: crear su archivo y sumarlo acá y en DICTS. */
export const LANGUAGES = [
  { code: "es", label: "Español" },
  { code: "en", label: "English" },
] as const;

export type Lang = (typeof LANGUAGES)[number]["code"];

const DICTS: Record<Lang, Dict> = { es, en };
const STORAGE_KEY = "stemly-lang";

/** Diccionario activo, para código que no es un componente (ej. avisos al guardar). */
let current: Dict = es;
export const getDict = () => current;

function isLang(value: unknown): value is Lang {
  return LANGUAGES.some((l) => l.code === value);
}

/** Idioma guardado; si no hay, el del sistema; si no está disponible, inglés. */
function detectLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isLang(saved)) return saved;
  } catch {
    // almacenamiento no disponible
  }
  for (const tag of navigator.languages ?? [navigator.language]) {
    const code = tag.toLowerCase().split("-")[0];
    if (isLang(code)) return code;
  }
  return "en";
}

type I18nValue = { t: Dict; lang: Lang; setLang: (lang: Lang) => void };

const I18nContext = createContext<I18nValue>({ t: es, lang: "es", setLang: () => {} });

export const useI18n = () => useContext(I18nContext);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang | null>(null);

  useEffect(() => {
    setLangState(detectLang());
  }, []);

  useEffect(() => {
    if (!lang) return;
    current = DICTS[lang];
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = (next: Lang) => {
    current = DICTS[next];
    setLangState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // sin almacenamiento: dura hasta cerrar la app
    }
  };

  // Hasta saber el idioma no se muestra nada (evita ver un idioma y que cambie al instante)
  if (!lang) return null;

  current = DICTS[lang];
  return <I18nContext.Provider value={{ t: DICTS[lang], lang, setLang }}>{children}</I18nContext.Provider>;
}
