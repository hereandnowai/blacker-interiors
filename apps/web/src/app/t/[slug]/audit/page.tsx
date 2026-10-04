import { INTL_TAG, type Locale } from "@designos/i18n";
import { buttonClass, EmptyState, Field, inputClass, PageHeader, Table, Td, Th } from "@designos/ui";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { apiFetch, rawApi } from "@/lib/api";

interface Page {
  items: {
    id: string;
    createdAt: string;
    actorUserId: string | null;
    actorKind: string;
    action: string;
    entityType: string;
    entityId: string | null;
    requestId: string | null;
  }[];
  nextCursor: string | null;
}

export default async function AuditPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ entityType?: string; action?: string; cursor?: string }>;
}) {
  const { slug } = await params;
  const q = await searchParams;
  const t = await getTranslations("audit");
  const locale = (await getLocale()) as Locale;
  const query = new URLSearchParams({ limit: "25" });
  for (const key of ["entityType", "action", "cursor"] as const) {
    const value = q[key];
    if (value) query.set(key, value);
  }
  const returnTo = `/t/${slug}/audit`;
  const page = await apiFetch<Page>(`/audit-events?${query.toString()}`, { tenant: slug, returnTo });
  const tz = await rawApi<{ timezone: string }>("/tenant", slug);
  const timeZone = tz?.status === 200 ? (tz.body as { timezone: string }).timezone : "UTC";
  const fmt = new Intl.DateTimeFormat(INTL_TAG[locale], {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone,
  });

  const older = new URLSearchParams();
  if (q.entityType) older.set("entityType", q.entityType);
  if (q.action) older.set("action", q.action);
  if (page.nextCursor) older.set("cursor", page.nextCursor);

  return (
    <>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <form method="get" className="mb-6 flex flex-wrap items-end gap-4">
        <Field label={t("filterEntity")} htmlFor="entityType">
          <input id="entityType" name="entityType" defaultValue={q.entityType ?? ""} className={inputClass} />
        </Field>
        <Field label={t("filterAction")} htmlFor="action">
          <input id="action" name="action" defaultValue={q.action ?? ""} className={inputClass} />
        </Field>
        <button type="submit" className={buttonClass("primary")}>
          {t("apply")}
        </button>
        <Link href={`/t/${slug}/audit`} className={buttonClass("secondary")}>
          {t("reset")}
        </Link>
      </form>
      {page.items.length === 0 ? (
        <EmptyState>{t("empty")}</EmptyState>
      ) : (
        <Table caption={t("title")}>
          <thead>
            <tr>
              <Th>{t("time")}</Th>
              <Th>{t("actor")}</Th>
              <Th>{t("action")}</Th>
              <Th>{t("entity")}</Th>
              <Th>{t("request")}</Th>
            </tr>
          </thead>
          <tbody>
            {page.items.map((e) => (
              <tr key={e.id}>
                <Td>
                  <time dateTime={e.createdAt}>{fmt.format(new Date(e.createdAt))}</time>
                </Td>
                <Td>{e.actorUserId ? e.actorKind : t("system")}</Td>
                <Td>
                  <code dir="ltr">{e.action}</code>
                </Td>
                <Td>
                  <code dir="ltr">{e.entityType}</code>
                </Td>
                <Td>
                  <code dir="ltr">{e.requestId?.slice(0, 8) ?? ""}</code>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {page.nextCursor ? (
        <Link href={`/t/${slug}/audit?${older.toString()}`} className={`${buttonClass("secondary")} mt-6`}>
          {t("older")}
        </Link>
      ) : null}
    </>
  );
}
