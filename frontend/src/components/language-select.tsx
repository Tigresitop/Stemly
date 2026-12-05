"use client";

import { Languages } from "lucide-react";

import { LANGUAGES, useI18n, type Lang } from "@/i18n";
import { mono } from "@/lib/fonts";

/** Selector de idioma, con el mismo estilo que las pastillas del encabezado. */
export function LanguageSelect() {
  const { t, lang, setLang } = useI18n();
  return (
    <label
      className={`${mono.className} relative flex items-center gap-1.5 rounded-full border border-white/10 py-1.5 pl-3 pr-3 text-[11px] uppercase tracking-wider text-zinc-500 transition-colors focus-within:text-white hover:text-white`}
      title={t.language}
    >
      <Languages className="size-3.5" aria-hidden />
      <span>{lang}</span>
      <select
        value={lang}
        onChange={(e) => setLang(e.target.value as Lang)}
        aria-label={t.language}
        className="absolute inset-0 cursor-pointer opacity-0"
      >
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code} className="bg-zinc-900 text-white normal-case">
            {l.label}
          </option>
        ))}
      </select>
    </label>
  );
}
