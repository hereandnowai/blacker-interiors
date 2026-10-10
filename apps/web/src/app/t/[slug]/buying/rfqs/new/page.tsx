import { focusRing, PageHeader } from "@designos/ui";
import type { Locale } from "@designos/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { RfqForm } from "@/components/rfq-form";
import { getMe, rawApi } from "@/lib/api";
import { orderFormData } from "@/lib/order-form-data";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("rfqs"))("newTitle") };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * A new request for prices. Opened from a project's materials (`?project=`), it starts with what that project
 * still has to order, as the server worked it out; the list can be changed before it is saved.
 */
export default async function NewRfqPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ project?: string }>;
}) {
  const { slug } = await params;
  const project = (await searchParams).project ?? "";
  const base = `/t/${slug}/buying/rfqs`;
  const returnTo = `${base}/new`;
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("purchases.write")) forbidden();
  const t = await getTranslations("rfqs");
  const data = await orderFormData({
    slug,
    returnTo,
    locale: (await getLocale()) as Locale,
    permissions: me.permissions,
  });
  const from = UUID.test(project) && data.projects.some((p) => p.id === project) ? project : "";
  const need =
    from !== "" && me.permissions.includes("stock.read")
      ? await rawApi<{ needs: { materialId: string; toOrder: string }[] }>(
          `/projects/${from}/material-requirement`,
          slug,
        )
      : null;
  const needs =
    need?.status === 200
      ? (need.body as { needs: { materialId: string; toOrder: string }[] }).needs
          .filter((n) => n.toOrder !== "0")
          .map((n) => ({ catalogItemId: n.materialId, quantity: n.toOrder }))
      : [];
  return (
    <>
      <Link
        href={base}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader title={t("newTitle")} description={t("newIntro")} />
      {needs.length > 0 ? <p className="mb-4 max-w-3xl text-ink-soft">{t("fromProject")}</p> : null}
      <RfqForm
        slug={slug}
        vendors={data.vendors}
        items={data.items}
        projects={data.projects}
        {...(from !== "" ? { projectId: from } : {})}
        needs={needs}
      />
    </>
  );
}
