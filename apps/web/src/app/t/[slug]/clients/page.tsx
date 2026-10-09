import { CLIENT_KINDS } from "@designos/config";
import { INTL_TAG, type Locale } from "@designos/i18n";
import {
  Badge,
  buttonClass,
  EmptyState,
  Field,
  focusRing,
  inputClass,
  PageHeader,
  Table,
  Td,
  Th,
} from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { apiFetch, getMe } from "@/lib/api";
import type { ClientPage } from "@/lib/clients";
import { memberLabel } from "@/lib/leads";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("clients"))("title") };
}

/** The workspace's clients, newest first, searchable by name, phone or e-mail (PRD M2). */
export default async function ClientsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ q?: string; kind?: string; cursor?: string }>;
}) {
  const { slug } = await params;
  const q = await searchParams;
  const base = `/t/${slug}/clients`;
  const t = await getTranslations("clients");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, base);
  const query = new URLSearchParams({ limit: "25" });
  const filters = new URLSearchParams();
  for (const key of ["q", "kind"] as const) {
    const value = q[key]?.trim();
    if (value) {
      query.set(key, value);
      filters.set(key, value);
    }
  }
  if (q.cursor) query.set("cursor", q.cursor);
  const page = await apiFetch<ClientPage>(`/clients?${query.toString()}`, { tenant: slug, returnTo: base });
  const date = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium" });
  const older = new URLSearchParams(filters);
  if (page.nextCursor) older.set("cursor", page.nextCursor);

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          me.permissions.includes("clients.write") ? (
            <Link href={`${base}/new`} className={buttonClass("primary")}>
              {t("add")}
            </Link>
          ) : undefined
        }
      />
      <form method="get" role="search" className="mb-6 flex flex-wrap items-end gap-4">
        <div className="min-w-56 flex-1">
          <Field label={t("search")} htmlFor="q">
            <input
              id="q"
              name="q"
              type="search"
              defaultValue={q.q ?? ""}
              placeholder={t("searchPlaceholder")}
              className={inputClass}
            />
          </Field>
        </div>
        <Field label={t("kind")} htmlFor="kind">
          <select id="kind" name="kind" defaultValue={q.kind ?? ""} className={inputClass}>
            <option value="">{t("any")}</option>
            {CLIENT_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`kinds.${kind}`)}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" className={buttonClass("primary")}>
          {t("apply")}
        </button>
        <Link href={base} className={buttonClass("secondary")}>
          {t("reset")}
        </Link>
      </form>
      {page.items.length === 0 ? (
        <EmptyState>{filters.size > 0 || q.cursor ? t("emptyFiltered") : t("empty")}</EmptyState>
      ) : (
        <Table caption={t("title")}>
          <thead>
            <tr>
              <Th>{t("name")}</Th>
              <Th>{t("kind")}</Th>
              <Th>{t("contact")}</Th>
              <Th>{t("owner")}</Th>
              <Th>{t("propertiesCount")}</Th>
              <Th>{t("added")}</Th>
            </tr>
          </thead>
          <tbody>
            {page.items.map((client) => (
              <tr key={client.id}>
                <Td>
                  <Link
                    href={`${base}/${client.id}`}
                    className={`rounded font-semibold text-accent underline-offset-4 hover:underline ${focusRing}`}
                  >
                    {client.name}
                  </Link>
                </Td>
                <Td>
                  <Badge>{t(`kinds.${client.kind}`)}</Badge>
                </Td>
                <Td>
                  {client.phone ? <span dir="ltr">{client.phone}</span> : null}
                  {client.phone && client.email ? <br /> : null}
                  {client.email ? <span dir="ltr">{client.email}</span> : null}
                </Td>
                <Td>
                  {client.owner ? (
                    memberLabel(client.owner)
                  ) : (
                    <span className="text-muted">{t("unassigned")}</span>
                  )}
                </Td>
                <Td>{client.properties}</Td>
                <Td>
                  <time dateTime={client.createdAt}>{date.format(new Date(client.createdAt))}</time>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {page.nextCursor ? (
        <Link href={`${base}?${older.toString()}`} className={`${buttonClass("secondary")} mt-6`}>
          {t("older")}
        </Link>
      ) : null}
    </>
  );
}
