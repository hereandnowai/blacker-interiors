import { Badge, buttonClass, focusRing, PageHeader, Table, Td, Th } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { apiFetch, getMe } from "@/lib/api";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("requirement"))("title") };
}

interface Requirement {
  quotes: { id: string; number: string; versionNo: number }[];
  needs: {
    materialId: string;
    name: string;
    category: string;
    unit: string;
    net: string;
    quantity: string;
    issued: string;
    atSite: string;
    onHand: string;
    short: string;
    onOrder: string;
    toOrder: string;
  }[];
  skipped: { quoteNumber: string; section: string; description: string; reason: string }[];
  unlinked: number;
}

/**
 * What a project needs in materials (PRD M11): the quantities of its accepted quotes times the recipes of the
 * catalogue items they were picked from, set against what has gone to the project and what its site holds. Every
 * figure was worked out on the server by the engine; nothing is worked out here, and no AI is involved.
 */
export default async function ProjectMaterialsPage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}) {
  const { slug, id } = await params;
  const back = `/t/${slug}/projects/${id}`;
  const returnTo = `${back}/materials`;
  const t = await getTranslations("requirement");
  const tc = await getTranslations("catalog");
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("stock.read")) forbidden();
  const project = await apiFetch<{ id: string; name: string }>(`/projects/${encodeURIComponent(id)}`, {
    tenant: slug,
    returnTo,
  });
  const need = await apiFetch<Requirement>(`/projects/${project.id}/material-requirement`, {
    tenant: slug,
    returnTo,
  });
  const unit = (key: string): string => (tc.has(`units.${key}`) ? tc(`units.${key}`) : key);
  // A number and its unit, in that order in every language here.
  const amount = (quantity: string, key: string): string => `${quantity} ${unit(key)}`;

  return (
    <>
      <Link
        href={back}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader
        title={t("title")}
        description={project.name}
        actions={
          // What is still to order can be put to vendors as it stands.
          me.permissions.includes("purchases.write") && need.needs.some((n) => n.toOrder !== "0") ? (
            <Link
              href={`/t/${slug}/buying/rfqs/new?project=${project.id}`}
              className={buttonClass("secondary")}
            >
              {t("askPrices")}
            </Link>
          ) : undefined
        }
      />
      {need.quotes.length === 0 ? (
        <p className="max-w-3xl text-muted">{t("noQuote")}</p>
      ) : (
        <p className="mb-4 max-w-3xl text-ink-soft">
          {t("from", { quotes: need.quotes.map((q) => `${q.number} (v${String(q.versionNo)})`).join(", ") })}
        </p>
      )}
      {need.needs.length > 0 ? (
        <Table caption={t("title")}>
          <thead>
            <tr>
              <Th>{t("material")}</Th>
              <Th>{t("needed")}</Th>
              <Th>{t("issued")}</Th>
              <Th>{t("atSite")}</Th>
              <Th>{t("onOrder")}</Th>
              <Th>{t("short")}</Th>
              <Th>{t("onHand")}</Th>
            </tr>
          </thead>
          <tbody>
            {need.needs.map((n) => (
              <tr key={n.materialId}>
                <Td>
                  {me.permissions.includes("stock.read") ? (
                    <Link
                      href={`/t/${slug}/buying/stock/item?id=${n.materialId}`}
                      className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                    >
                      {n.name}
                    </Link>
                  ) : (
                    n.name
                  )}
                  <span className="block text-sm text-muted">{tc(`categories.${n.category}`)}</span>
                </Td>
                <Td>
                  <span className="font-semibold text-ink">{amount(n.quantity, n.unit)}</span>
                  {n.net !== n.quantity ? (
                    <span className="block text-sm text-muted">
                      {t("net", { amount: amount(n.net, n.unit) })}
                    </span>
                  ) : null}
                </Td>
                <Td>{amount(n.issued, n.unit)}</Td>
                <Td>{amount(n.atSite, n.unit)}</Td>
                <Td>{amount(n.onOrder, n.unit)}</Td>
                <Td>
                  {n.toOrder === "0" ? (
                    <Badge tone="good">{t(n.short === "0" ? "covered" : "onItsWay")}</Badge>
                  ) : (
                    <span className="font-semibold text-bad">{amount(n.toOrder, n.unit)}</span>
                  )}
                </Td>
                <Td>{amount(n.onHand, n.unit)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : need.quotes.length > 0 ? (
        <p className="max-w-3xl text-muted">{t("noNeeds")}</p>
      ) : null}

      {need.skipped.length > 0 ? (
        <section aria-labelledby="requirement-skipped" className="mt-8 max-w-4xl">
          <h2 id="requirement-skipped" className="mb-2 text-lg font-bold text-ink">
            {t("skipped.title")}
          </h2>
          <p className="mb-3 text-ink-soft">{t("skipped.intro")}</p>
          <ul className="flex list-disc flex-col gap-1 ps-5 text-ink">
            {need.skipped.map((s, i) => (
              <li key={i}>
                <bdi>{s.section}</bdi>: <bdi>{s.description}</bdi>. {t(`skipped.${s.reason}`)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {need.unlinked > 0 ? (
        <p className="mt-6 max-w-3xl text-sm text-ink-soft">{t("unlinked", { count: need.unlinked })}</p>
      ) : null}
    </>
  );
}
