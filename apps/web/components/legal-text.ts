import { DEFAULT_LOCALE, isLocale, type Locale } from "../i18n/core";

// Public pages (legal texts, Meta deletion status) are opened without a
// session, often by Meta's reviewers. Order: ?lang= → saved cookie →
// browser language → default.
export function resolvePublicLocale({
  query,
  cookie,
  acceptLanguage,
}: {
  query?: string | string[] | null;
  cookie?: string | null;
  acceptLanguage?: string | null;
}): Locale {
  const lang = Array.isArray(query) ? query[0] : query;
  if (isLocale(lang)) return lang;
  if (isLocale(cookie)) return cookie;
  for (const part of (acceptLanguage ?? "").split(",")) {
    const [tag, ...params] = part.trim().toLowerCase().split(";");
    if (params.some((p) => /^q=0(\.0*)?$/.test(p.trim()))) continue;
    const primary = tag.split("-")[0];
    if (isLocale(primary)) return primary;
  }
  return DEFAULT_LOCALE;
}

export type TextSegment =
  | { kind: "text"; text: string }
  | { kind: "link"; text: string; href: string };

const LINK =
  /\/legal\/(?:privacy|terms|deletion)\b|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

// Turns the internal legal paths and e-mail addresses of a plain-text legal
// body into links; `lang` keeps the reader on the same language.
export function linkifyLegalText(text: string, lang?: Locale): TextSegment[] {
  const segments: TextSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(LINK)) {
    const start = match.index ?? 0;
    if (start > last)
      segments.push({ kind: "text", text: text.slice(last, start) });
    const value = match[0];
    const href = value.startsWith("/")
      ? lang
        ? `${value}?lang=${lang}`
        : value
      : `mailto:${value}`;
    segments.push({ kind: "link", text: value, href });
    last = start + value.length;
  }
  if (last < text.length)
    segments.push({ kind: "text", text: text.slice(last) });
  return segments;
}
