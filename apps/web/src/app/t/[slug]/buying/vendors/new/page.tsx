import { focusRing, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { VendorForm } from "@/components/vendor-form";
import { getMe } from "@/lib/api";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("vendors"))("newTitle") };
}

export default async function NewVendorPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const base = `/t/${slug}/buying/vendors`;
  const me = await getMe(slug, `${base}/new`);
  if (!me.permissions.includes("vendors.manage")) forbidden();
  const t = await getTranslations("vendors");
  return (
    <>
      <Link
        href={base}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader title={t("newTitle")} />
      <VendorForm slug={slug} />
    </>
  );
}
