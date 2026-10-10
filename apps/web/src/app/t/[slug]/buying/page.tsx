import { Card, focusRing, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getMe } from "@/lib/api";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("buying"))("title") };
}

/**
 * Buying (PRD M11): the way in to everything about what the firm buys. It lists what the reader may open; more is
 * added here as the phase goes on (stock, requests for prices, purchase orders, goods received).
 */
export default async function BuyingPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const base = `/t/${slug}/buying`;
  const t = await getTranslations("buying");
  const me = await getMe(slug, base);
  const sections = [
    ...(me.permissions.includes("vendors.read")
      ? [{ href: `${base}/vendors`, title: t("vendors.title"), about: t("vendors.about") }]
      : []),
    ...(me.permissions.includes("purchases.read")
      ? [
          { href: `${base}/rfqs`, title: t("rfqs.title"), about: t("rfqs.about") },
          { href: `${base}/orders`, title: t("orders.title"), about: t("orders.about") },
        ]
      : []),
    ...(me.permissions.includes("stock.read")
      ? [{ href: `${base}/stock`, title: t("stock.title"), about: t("stock.about") }]
      : []),
  ];
  if (sections.length === 0) forbidden();
  return (
    <>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <ul className="grid max-w-4xl gap-4 sm:grid-cols-2">
        {sections.map((section) => (
          <li key={section.href}>
            <Card>
              <h2 className="text-lg font-bold text-ink">
                <Link href={section.href} className={`rounded underline underline-offset-4 ${focusRing}`}>
                  {section.title}
                </Link>
              </h2>
              <p className="mt-1 text-ink-soft">{section.about}</p>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}
