import { availableLocales, loadLocale } from "../core/loader.js";
import { KhoemError } from "../core/errors.js";
import { COLOR_TERMS } from "./colors.js";
import { PHRASE_TERMS } from "./phrases.js";

/** Any locale with translation data. Colors and phrases only cover en, km, zh; other languages use UI words. */
export type DictLang = string;
type CoreLang = "en" | "km" | "zh";
const CORE: readonly CoreLang[] = ["en", "km", "zh"];

interface Entry {
  key: string;
  source: "ui" | "color" | "phrase";
  texts: Record<string, string>;
}

export interface DictMatch {
  key: string;
  source: "ui" | "color" | "phrase";
  original: string;
  text: string;
  missing: boolean;
}

export interface DictResult {
  query: string;
  from: DictLang;
  to: DictLang;
  found: boolean;
  matches: DictMatch[];
  suggestions: DictMatch[];
}

const norm = (s: string): string =>
  s.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ").replace(/[.។?!？！。]+$/u, "");

async function build(langs: readonly string[]): Promise<Entry[]> {
  const wanted = [...new Set(["en", ...langs])];
  const tables = await Promise.all(wanted.map((l) => loadLocale(l)));
  const entries: Entry[] = [];
  for (const [key, v] of Object.entries(tables[0]!)) {
    if (typeof v !== "string") continue;
    const texts: Record<string, string> = {};
    wanted.forEach((lang, i) => {
      const t = tables[i]![key];
      texts[lang] = typeof t === "string" ? t : "";
    });
    entries.push({ key, source: "ui", texts });
  }
  const core = (t: Record<CoreLang, string>): Record<string, string> =>
    Object.fromEntries(wanted.map((l) => [l, CORE.includes(l as CoreLang) ? t[l as CoreLang] : ""]));
  for (const c of COLOR_TERMS) entries.push({ key: "color." + c.id, source: "color", texts: core(c) });
  for (const p of PHRASE_TERMS) entries.push({ key: "phrase." + p.id, source: "phrase", texts: core(p) });
  return entries;
}

const indexes = new Map<string, Promise<Entry[]>>();
function getIndex(from: string, to: string): Promise<Entry[]> {
  const id = from + "|" + to;
  let index = indexes.get(id);
  if (!index) {
    index = build([from, to]).catch((e: unknown) => {
      indexes.delete(id);
      throw e;
    });
    indexes.set(id, index);
  }
  return index;
}

export async function lookupDictionary(query: string, from: string, to: string): Promise<DictResult> {
  const known = availableLocales();
  if (!known.includes(from) || !known.includes(to)) {
    throw new KhoemError("INVALID_LOCALE", "from and to must be languages with translation data (see /health)");
  }
  const q = norm(query);
  const all = await getIndex(from, to);
  // A color/phrase has no text outside en, km, zh: borrow it from a UI word with the same English.
  const byEnglish = new Map<string, string>();
  for (const e of all) {
    if (e.source === "ui" && e.texts[to]) byEnglish.set(norm(e.texts["en"] ?? ""), e.texts[to]!);
  }
  const mk = (e: Entry): DictMatch => {
    const text = e.texts[to] || byEnglish.get(norm(e.texts["en"] ?? "")) || "";
    return { key: e.key, source: e.source, original: e.texts[from] ?? "", text, missing: text === "" };
  };
  const withText = all.filter((e) => Boolean(e.texts[from]));
  const matches = withText.filter((e) => norm(e.texts[from]!) === q).map(mk);
  let suggestions: DictMatch[] = [];
  if (matches.length === 0 && q.length >= 2) {
    suggestions = withText
      .filter((e) => {
        const n = norm(e.texts[from]!);
        return n.includes(q) || (n.length >= 2 && q.includes(n));
      })
      .slice(0, 8)
      .map(mk);
  }
  return { query, from, to, found: matches.length > 0, matches: matches.slice(0, 8), suggestions };
}
