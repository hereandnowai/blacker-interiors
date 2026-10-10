import { INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, focusRing, PageHeader, Table, Td, Th } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { SiteItemForm } from "@/components/site-item-form";
import { apiFetch, getMe } from "@/lib/api";
import { SITE_ITEM_KINDS, SITE_ITEM_STATUSES, SITE_ITEM_TONE, type SiteItemList } from "@/lib/site-items";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("siteItems"))("title") };
}

/**
 * A project's snags and issues (PRD M13): what is not right in the work and has to be put right before handover,
 * and what stands in the way of the work. What is open comes first. Whoever is on site raises them.
 */
export default async function SiteItemsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ kind?: string }>;
}) {
  const { slug, id } = await params;
  const asked = (await searchParams).kind;
  const kind = SITE_ITEM_KINDS.find((k) => k === asked) ?? "snag";
  const site = `/t/${slug}/projects/${id}/site`;
  const base = `${site}/items`;
  const t = await getTranslations("siteItems");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, base);
  if (!me.permissions.includes("site.read")) forbidden();
  const list = await apiFetch<SiteItemList>(`/projects/${encodeURIComponent(id)}/site-items?kind=${kind}`, {
    tenant: slug,
    returnTo: `${base}?kind=${kind}`,
  });
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const date = (iso: string | null): string => (iso ? day.format(new Date(`${iso}T00:00:00Z`)) : "");

  return (
    <>
      <Link
        href={site}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("backToSite")}
      </Link>
      <PageHeader title={t("title")} description={list.project.name} />
      <nav
        aria-label={t("kinds.label")}
        className="mb-5 flex w-fit rounded-lg border border-line-strong bg-surface p-0.5"
      >
        {SITE_ITEM_KINDS.map((k) => (
          <Link
            key={k}
            href={`${base}?kind=${k}`}
            aria-current={k === kind ? "page" : undefined}
            className={`inline-flex min-h-10 items-center rounded-md px-3.5 text-sm ${focusRing} ${
              k === kind ? "bg-tint font-semibold text-ink" : "font-medium text-ink-soft hover:bg-tint"
            }`}
          >
            {t(`kinds.${k}`, { open: list.counts[k].open + list.counts[k].fixed })}
          </Link>
        ))}
      </nav>
      <p className="mb-4 flex flex-wrap gap-2">
        {SITE_ITEM_STATUSES.filter((status) => kind === "snag" || status !== "fixed").map((status) => (
          <Badge key={status} tone={SITE_ITEM_TONE[status]}>
            {t(`counts.${status}`, { count: list.counts[kind][status] })}
          </Badge>
        ))}
      </p>
      {list.items.length === 0 ? (
        <p className="mb-6 text-muted">{t(`empty.${kind}`)}</p>
      ) : (
        <div className="mb-6">
          <Table caption={t(`caption.${kind}`)}>
            <thead>
              <tr>
                <Th>{t(`columns.${kind}`)}</Th>
                <Th>{t("fields.location")}</Th>
                <Th>{t("fields.assignedTo")}</Th>
                <Th>{t("fields.dueOn")}</Th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((item) => (
                <tr key={item.id}>
                  <Td>
                    <span className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`${base}/${item.id}`}
                        className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                      >
                        {t(`numbered.${item.kind}`, { number: item.number })}: {item.title}
                      </Link>
                      <Badge tone={SITE_ITEM_TONE[item.status]}>{t(`statuses.${item.status}`)}</Badge>
                      {item.priority === "high" ? <Badge tone="bad">{t("priorities.high")}</Badge> : null}
                      {item.late ? <Badge tone="bad">{t("late")}</Badge> : null}
                    </span>
                    {item.photoCount > 0 ? (
                      <span className="block text-sm text-muted">
                        {t("photoCount", { count: item.photoCount })}
                      </span>
                    ) : null}
                  </Td>
                  <Td>{item.location ?? ""}</Td>
                  <Td>{item.assignedTo ?? ""}</Td>
                  <Td>{date(item.dueOn)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
      {list.canRaise ? (
        <section
          aria-labelledby="site-item-raise"
          className="max-w-3xl rounded-xl border border-line bg-surface p-5"
        >
          <h2 id="site-item-raise" className="mb-3 text-lg font-bold text-ink">
            {t(`raise.${kind}`)}
          </h2>
          <SiteItemForm slug={slug} projectId={list.project.id} kind={kind} />
        </section>
      ) : null}
    </>
  );
}
