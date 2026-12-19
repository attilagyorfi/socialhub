import { cookies, headers } from "next/headers";
import { metaDeletionStatus } from "../../../../../../packages/server/meta-compliance";
import { resolvePublicLocale } from "../../../../components/legal-text";
import {
  intlLocale,
  LOCALE_COOKIE,
  translate,
  type MessageKey,
  type Vars,
} from "../../../../i18n/core";

export const dynamic = "force-dynamic";

// Status page linked from Meta's data deletion confirmation.
export default async function MetaDeletionStatus({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ lang?: string | string[] }>;
}) {
  const { code } = await params;
  const locale = resolvePublicLocale({
    query: (await searchParams).lang,
    cookie: (await cookies()).get(LOCALE_COOKIE)?.value,
    acceptLanguage: (await headers()).get("accept-language"),
  });
  const t = (key: MessageKey, vars?: Vars) => translate(locale, key, vars);
  const request = await metaDeletionStatus(code);
  const when = (value: Date) =>
    new Date(value).toLocaleString(intlLocale(locale), {
      timeZone: "Europe/Budapest",
    });
  return (
    <main className="legal" lang={locale}>
      <a href={`/legal/privacy?lang=${locale}`}>
        ← {t("compliance.privacyLink")}
      </a>
      <h1>{t("compliance.title")}</h1>
      {request ? (
        <>
          <p className="notice" role="status">
            {t(`compliance.status.${request.status}`)}
          </p>
          <p>{t("compliance.code", { code })}</p>
          <p>{t("compliance.requested", { date: when(request.createdAt) })}</p>
          {request.completedAt && (
            <p>
              {t("compliance.completed", { date: when(request.completedAt) })}
            </p>
          )}
          <p>{t("compliance.scope")}</p>
        </>
      ) : (
        <p className="notice" role="alert">
          {t("compliance.notFound")}
        </p>
      )}
      <p>{t("compliance.contact")}</p>
    </main>
  );
}
