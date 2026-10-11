import { buttonClass, Card, Field, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ProjectForm } from "@/components/project-form";
import { apiFetch, getMe } from "@/lib/api";
import { addressText, type ClientDetail, type ClientPage } from "@/lib/clients";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("projects"))("newTitle") };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * A new project is started from its client (`?client=<id>`), so the client and its properties are known. Without
 * one (from the list of projects), the page first asks whose project it is.
 */
export default async function NewProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ client?: string; q?: string }>;
}) {
  const { slug } = await params;
  const asked = await searchParams;
  const clientId = asked.client ?? "";
  if (clientId !== "" && !UUID.test(clientId)) notFound();
  const returnTo = `/t/${slug}/projects/new${clientId === "" ? "" : `?client=${clientId}`}`;
  const t = await getTranslations("projects");
  const tc = await getTranslations("clients");
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("projects.write") || !me.permissions.includes("clients.read")) forbidden();
  if (clientId === "") {
    // Reached from the list of projects, where no client is known yet: the client is chosen first.
    const q = (asked.q ?? "").trim().slice(0, 100);
    const query = new URLSearchParams({ limit: "50" });
    if (q !== "") query.set("q", q);
    const found = await apiFetch<ClientPage>(`/clients?${query.toString()}`, { tenant: slug, returnTo });
    return (
      <>
        <PageHeader title={t("pickClient")} description={t("pickClientIntro")} />
        <form method="get" role="search" className="mb-5 flex flex-wrap items-end gap-3">
          <Field label={t("pickClientSearch")} htmlFor="project-client-q">
            <input id="project-client-q" name="q" defaultValue={q} maxLength={100} className={inputClass} />
          </Field>
          <button type="submit" className={buttonClass("secondary")}>
            {t("pickClientFind")}
          </button>
        </form>
        <Card className="max-w-3xl">
          {found.items.length === 0 ? (
            <p className="text-muted">{t("pickClientNone")}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line">
              {found.items.map((client) => (
                <li key={client.id}>
                  <Link
                    href={`/t/${slug}/projects/new?client=${client.id}`}
                    aria-label={t("pickClientFor", { name: client.name })}
                    className={`flex min-h-11 items-center rounded py-2 font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                  >
                    <bdi>{client.name}</bdi>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {me.permissions.includes("clients.write") ? (
          <p className="mt-5">
            <Link href={`/t/${slug}/clients/new`} className={buttonClass("secondary")}>
              {t("pickClientNew")}
            </Link>
          </p>
        ) : null}
      </>
    );
  }
  const [client, tenant] = await Promise.all([
    apiFetch<ClientDetail>(`/clients/${clientId}`, { tenant: slug, returnTo }),
    apiFetch<{ baseCurrency: string; areaUnit: string }>("/tenant", { tenant: slug, returnTo }),
  ]);
  return (
    <>
      <PageHeader title={t("newTitle")} description={client.name} />
      <ProjectForm
        slug={slug}
        client={client}
        properties={client.propertyList.map((p) => ({
          id: p.id,
          label: p.label ?? addressText(p) ?? tc("unnamedProperty"),
        }))}
        areaUnit={tenant.areaUnit}
        currency={tenant.baseCurrency}
        cancelHref={`/t/${slug}/clients/${client.id}`}
      />
    </>
  );
}
