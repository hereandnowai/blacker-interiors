import { buttonClass, Card, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { apiFetch, getMe } from "@/lib/api";
import { saveCapture } from "@/lib/capture-actions";
import { env } from "@/lib/env";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("capture"))("title") };
}

const ERRORS = ["origins", "generic"] as const;

/** The workspace's public enquiry form: on or off, its link, and the websites that may show it in their own pages. */
export default async function EnquiryFormSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ error?: string; line?: string; saved?: string }>;
}) {
  const { slug } = await params;
  const q = await searchParams;
  const returnTo = `/t/${slug}/settings/enquiry-form`;
  const t = await getTranslations("capture");
  const tp = await getTranslations("pipeline");
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("pipeline.manage")) forbidden();
  const capture = await apiFetch<{ enabled: boolean; embedOrigins: string[] }>("/crm/capture", {
    tenant: slug,
    returnTo,
  });
  const errorKey = ERRORS.find((e) => e === q.error);
  const link = new URL(`/enquiry/${slug}`, env().PUBLIC_URL).toString();
  const code = `<iframe src="${link}?embed=1" title="Enquiry form" style="width:100%;min-height:900px;border:0" loading="lazy"></iframe>`;
  const mono = "block overflow-x-auto rounded-lg border border-line bg-ground p-3 font-mono text-sm text-ink";

  return (
    <>
      <Link
        href={`/t/${slug}/settings`}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {tp("back")}
      </Link>
      <PageHeader title={t("title")} description={t("subtitle")} />
      {errorKey ? (
        <p role="alert" className="mb-6 max-w-3xl rounded-lg bg-bad-tint p-3 font-semibold text-bad">
          {t(`errors.${errorKey}`, { line: /^\d{1,3}$/.test(q.line ?? "") ? Number(q.line) : 1 })}
        </p>
      ) : q.saved ? (
        <p role="status" className="mb-6 max-w-3xl rounded-lg bg-good-tint p-3 font-semibold text-good">
          {t("saved")}
        </p>
      ) : null}
      <form action={saveCapture} className="flex max-w-3xl flex-col gap-6">
        <input type="hidden" name="slug" value={slug} />
        <Card className="flex flex-col gap-3">
          <label className="flex min-h-11 items-center gap-2 font-semibold text-ink">
            <input
              type="checkbox"
              name="enabled"
              defaultChecked={capture.enabled}
              className={`size-4 accent-accent ${focusRing}`}
            />
            {t("enabled")}
          </label>
          {capture.enabled ? null : <p className="text-muted">{t("off")}</p>}
        </Card>
        {capture.enabled ? (
          <Card aria-labelledby="capture-link" className="flex flex-col gap-2">
            <h2 id="capture-link" className="text-lg font-bold text-ink">
              {t("linkTitle")}
            </h2>
            <p className="text-muted">{t("linkHint")}</p>
            <a href={link} dir="ltr" className={`${mono} underline underline-offset-4 ${focusRing}`}>
              {link}
            </a>
          </Card>
        ) : null}
        <Card aria-labelledby="capture-embed" className="flex flex-col gap-3">
          <h2 id="capture-embed" className="text-lg font-bold text-ink">
            {t("embedTitle")}
          </h2>
          <p className="text-muted">{t("embedHint")}</p>
          <div className="flex flex-col gap-1">
            <label htmlFor="capture-origins" className="text-sm font-semibold text-ink">
              {t("origins")}
            </label>
            <textarea
              id="capture-origins"
              name="origins"
              rows={3}
              dir="ltr"
              defaultValue={capture.embedOrigins.join("\n")}
              className={`${inputClass} py-2 font-mono`}
            />
          </div>
          {capture.enabled && capture.embedOrigins.length > 0 ? (
            <div className="flex flex-col gap-1">
              <p className="text-sm font-semibold text-ink">{t("code")}</p>
              <code dir="ltr" className={mono}>
                {code}
              </code>
            </div>
          ) : null}
        </Card>
        <button type="submit" className={`${buttonClass("primary")} self-start`}>
          {t("save")}
        </button>
      </form>
    </>
  );
}
