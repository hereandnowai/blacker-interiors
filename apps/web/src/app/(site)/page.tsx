import { buttonClass, Card, EmptyState, PageHeader } from "@designos/ui";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getMyTenants, getProfileQuiet } from "@/lib/api";
import { getSession } from "@/lib/session";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ login_error?: string }>;
}) {
  const t = await getTranslations();
  const session = await getSession();
  const { login_error: loginError } = await searchParams;

  if (!session) {
    return (
      <Card className="mx-auto mt-6 max-w-2xl px-6 py-12 text-center sm:px-12">
        {loginError ? (
          <p role="alert" className="mb-6 rounded-lg bg-bad-tint p-3 font-semibold text-bad">
            {loginError === "expired" ? t("landing.loginExpired") : t("landing.loginFailed")}
          </p>
        ) : null}
        <h1 className="text-3xl leading-tight font-bold tracking-tight text-ink sm:text-4xl">
          {t("landing.title")}
        </h1>
        <p className="mx-auto mt-4 max-w-prose text-lg text-ink-soft">{t("landing.subtitle")}</p>
        <p className="mt-8 text-muted">{t("landing.signInPrompt")}</p>
        <a href="/auth/login" className={`${buttonClass("primary")} mt-4 px-6`}>
          {t("common.signIn")}
        </a>
      </Card>
    );
  }

  const [tenants, profile] = await Promise.all([getMyTenants("/"), getProfileQuiet()]);
  const isSuperAdmin = profile?.platformRole === "super_admin";
  const only = tenants.length === 1 ? tenants[0] : undefined;
  if (only && !isSuperAdmin) redirect(`/t/${only.slug}`);
  if (tenants.length === 0 && isSuperAdmin) redirect("/admin");

  return (
    <>
      <PageHeader title={t("tenants.title")} />
      {tenants.length === 0 ? (
        <EmptyState>{t("tenants.empty")}</EmptyState>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {tenants.map((tenant) => (
            <li key={tenant.slug}>
              <Card>
                <h2 className="text-lg font-bold text-ink">{tenant.name}</h2>
                <p className="mt-1 text-sm text-muted">
                  {t.has(`roles.${tenant.role}`) ? t(`roles.${tenant.role}`) : tenant.role}
                </p>
                <Link href={`/t/${tenant.slug}`} className={`${buttonClass("primary")} mt-4`}>
                  {t("tenants.open")}
                </Link>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
