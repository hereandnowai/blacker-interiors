import { buttonClass, Card, PageHeader } from "@designos/ui";
import { ScrollText, SlidersHorizontal, UserPlus, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PrivacyConsentBanner } from "@/components/consent-banner";
import { getMe } from "@/lib/api";
import { getSession } from "@/lib/session";

function QuickLink({
  icon: Icon,
  title,
  description,
  href,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  href: string;
  action: string;
}) {
  return (
    <Card className="flex h-full flex-col gap-3">
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-tint text-accent"
        >
          <Icon className="size-5" />
        </span>
        <div>
          <h3 className="font-semibold text-ink">{title}</h3>
          <p className="mt-0.5 text-sm text-muted">{description}</p>
        </div>
      </div>
      <Link href={href} className={`${buttonClass("secondary")} mt-auto self-start`}>
        {action}
      </Link>
    </Card>
  );
}

export default async function Dashboard({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const t = await getTranslations();
  const me = await getMe(slug, `/t/${slug}`);
  const session = await getSession();
  const roleLabel = t.has(`roles.${me.role}`) ? t(`roles.${me.role}`) : me.role;
  return (
    <>
      <PageHeader
        title={t("dashboard.welcome", {
          name: session?.name && session.name.length > 0 ? session.name : me.email,
        })}
        description={t("dashboard.yourRole", { role: roleLabel })}
      />
      <PrivacyConsentBanner slug={slug} />
      <h2 className="mb-3 text-lg font-bold text-ink">{t("dashboard.quickLinks")}</h2>
      <ul className="grid gap-4 sm:grid-cols-2">
        {me.permissions.includes("leads.read") ? (
          <li>
            <QuickLink
              icon={UserPlus}
              title={t("dashboard.leads")}
              description={t("leads.subtitle")}
              href={`/t/${slug}/leads`}
              action={t("common.open")}
            />
          </li>
        ) : null}
        {me.permissions.includes("tenant.settings.read") ? (
          <li>
            <QuickLink
              icon={SlidersHorizontal}
              title={t("dashboard.settings")}
              description={t("settings.subtitle")}
              href={`/t/${slug}/settings`}
              action={t("common.open")}
            />
          </li>
        ) : null}
        {me.permissions.includes("audit.read") ? (
          <li>
            <QuickLink
              icon={ScrollText}
              title={t("dashboard.audit")}
              description={t("audit.subtitle")}
              href={`/t/${slug}/audit`}
              action={t("common.open")}
            />
          </li>
        ) : null}
      </ul>
    </>
  );
}
