import { describe, expect, it } from "vitest";
import {
  linkifyLegalText,
  resolvePublicLocale,
} from "../apps/web/components/legal-text";

describe("resolvePublicLocale", () => {
  it("prefers ?lang over cookie and browser language", () => {
    expect(
      resolvePublicLocale({ query: "en", cookie: "hu", acceptLanguage: "hu" }),
    ).toBe("en");
    expect(resolvePublicLocale({ query: ["hu", "en"] })).toBe("hu");
  });

  it("falls back to the cookie, then Accept-Language, then Hungarian", () => {
    expect(resolvePublicLocale({ query: "de", cookie: "en" })).toBe("en");
    expect(
      resolvePublicLocale({ acceptLanguage: "de-DE,en-US;q=0.8,hu;q=0.5" }),
    ).toBe("en");
    expect(resolvePublicLocale({ acceptLanguage: "en;q=0, hu-HU" })).toBe("hu");
    expect(resolvePublicLocale({ acceptLanguage: "fr" })).toBe("hu");
    expect(resolvePublicLocale({})).toBe("hu");
  });
});

describe("linkifyLegalText", () => {
  it("links legal paths with the reader's language and e-mail addresses", () => {
    expect(
      linkifyLegalText(
        "See /legal/deletion or write to info@g2amarketing.hu.",
        "en",
      ),
    ).toEqual([
      { kind: "text", text: "See " },
      {
        kind: "link",
        text: "/legal/deletion",
        href: "/legal/deletion?lang=en",
      },
      { kind: "text", text: " or write to " },
      {
        kind: "link",
        text: "info@g2amarketing.hu",
        href: "mailto:info@g2amarketing.hu",
      },
      { kind: "text", text: "." },
    ]);
  });

  it("leaves other text and unknown paths alone", () => {
    expect(linkifyLegalText("Nothing at /legal/other here")).toEqual([
      { kind: "text", text: "Nothing at /legal/other here" },
    ]);
    expect(linkifyLegalText("(/legal/privacy)")).toEqual([
      { kind: "text", text: "(" },
      { kind: "link", text: "/legal/privacy", href: "/legal/privacy" },
      { kind: "text", text: ")" },
    ]);
  });
});
