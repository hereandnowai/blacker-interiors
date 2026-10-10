import { focusRing, PageHeader } from "@designos/ui";
import type { Locale } from "@designos/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { OrderForm } from "@/components/order-form";
import { getMe } from "@/lib/api";
import { orderFormData } from "@/lib/order-form-data";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("orders"))("newTitle") };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function NewOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ vendor?: string }>;
}) {
  const { slug } = await params;
  const vendor = (await searchParams).vendor ?? "";
  const base = `/t/${slug}/buying/orders`;
  const returnTo = `${base}/new`;
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("purchases.write")) forbidden();
  const t = await getTranslations("orders");
  const data = await orderFormData({
    slug,
    returnTo,
    locale: (await getLocale()) as Locale,
    permissions: me.permissions,
  });
  return (
    <>
      <Link
        href={base}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader title={t("newTitle")} description={t("newIntro")} />
      {data.vendors.length === 0 ? (
        <p className="max-w-3xl text-muted">{t("noVendors")}</p>
      ) : (
        <OrderForm slug={slug} {...data} {...(UUID.test(vendor) ? { vendorId: vendor } : {})} />
      )}
    </>
  );
}
