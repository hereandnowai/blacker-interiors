import { INTL_TAG, type Locale } from "@designos/i18n";
import { buttonClass, Card, focusRing } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/language-switcher";
import { portalCall, SLUG, type PortalMe } from "@/lib/portal";
import { portalSignOut } from "@/lib/portal-actions";
import { publicApi } from "@/lib/public-api";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const workspace = SLUG.test(slug) ? await publicApi<{ name: string }>(slug, "/portal/workspace") : null;
  const t = await getTranslations("portal");
  return {
    title:
      workspace?.status === 200
        ? t("title", { workspace: (workspace.body as { name: string }).name })
        : undefined,
    robots: { index: false },
  };
}

/**
 * A client's own page with a firm (PRD M6; Phase 3 S9): who they are and their projects. Without a session the
 * page says how to get in and nothing else. Everything shown comes from the API as this client; a project is
 * never looked up by its id alone.
 */
export default async function PortalHomePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!SLUG.test(slug)) notFound();
  const workspace = await publicApi<{ name: string }>(slug, "/portal/workspace");
  if (workspace?.status !== 200) notFound();
  const firm = (workspace.body as { name: string }).name;
  const t = await getTranslations("portal");
  const tp = await getTranslations("projects");
  const locale = (await getLocale()) as Locale;
  const answer = await portalCall(slug, "/me");
  const me = answer?.status === 200 ? (answer.body as PortalMe) : null;
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium" });
  return (
    <main id="main" className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight text-ink">
            {me ? t("home.hello", { name: me.client.name }) : t("signedOut.heading")}
          </h1>
          <p className="mt-1 text-muted">{me ? t("home.intro", { workspace: firm }) : t("signedOut.text")}</p>
        </div>
        <LanguageSwitcher />
      </div>
      {me ? (
        <>
          <Card aria-labelledby="portal-projects">
            <h2 id="portal-projects" className="mb-3 text-lg font-bold text-ink">
              {t("home.projects")}
            </h2>
            {me.projects.length === 0 ? (
              <p className="text-muted">{t("home.none")}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {me.projects.map((project) => (
                  <li
                    key={project.id}
                    className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3"
                  >
                    <Link
                      href={`/portal/${slug}/projects/${project.id}`}
                      aria-label={t("home.open", { name: project.name })}
                      className={`inline-flex min-h-11 items-center rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                    >
                      <bdi>{project.name}</bdi>
                    </Link>
                    <span className="text-ink-soft">
                      {tp.has(`statuses.${project.status}`)
                        ? tp(`statuses.${project.status}`)
                        : project.status}
                      {" · "}
                      {t("home.since", { date: when.format(new Date(project.since)) })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <form action={portalSignOut} className="mt-6">
            <input type="hidden" name="slug" value={slug} />
            <button type="submit" className={buttonClass("ghost")}>
              {t("home.signOut")}
            </button>
          </form>
        </>
      ) : null}
    </main>
  );
}
