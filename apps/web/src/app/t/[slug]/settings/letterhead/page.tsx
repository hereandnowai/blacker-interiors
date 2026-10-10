import { buttonClass, Card, Field, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { apiFetch, getMe } from "@/lib/api";
import { removeLogo, saveLetterhead, uploadLogo } from "@/lib/letterhead-actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("letterhead"))("title") };
}

interface Letterhead {
  name: string;
  letterhead: {
    bandColour: string | null;
    footerColour: string | null;
    address: string | null;
    phone: string | null;
    email: string | null;
    website: string | null;
    signatoryName: string | null;
    signatoryTitle: string | null;
  };
  logo: { contentType: string; bytes: number; sha256: string } | null;
}

const ERRORS = ["colour", "email", "logo", "logoMissing", "storage", "generic"] as const;

/**
 * The letterhead of a workspace's documents (Phase 2 S8): its logo, the colours of the bands at the top and the
 * bottom, where to reach the firm and who signs. It is what every quote PDF carries. Only someone who looks after
 * the workspace's settings changes it.
 */
export default async function LetterheadPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const { slug } = await params;
  const { saved } = await searchParams;
  const returnTo = `/t/${slug}/settings/letterhead`;
  const t = await getTranslations("letterhead");
  const tp = await getTranslations("pipeline");
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("tenant.settings.update")) forbidden();
  const data = await apiFetch<Letterhead>("/letterhead", { tenant: slug, returnTo });
  const l = data.letterhead;
  const messages: Record<string, string> = {};
  for (const key of ERRORS) messages[key] = t(`errors.${key}`);
  const text = (
    id: string,
    name: string,
    label: string,
    value: string | null,
    max: number,
    type = "text",
  ) => (
    <Field label={label} htmlFor={id}>
      <input
        id={id}
        name={name}
        type={type}
        maxLength={max}
        defaultValue={value ?? ""}
        autoComplete="off"
        className={inputClass}
      />
    </Field>
  );
  const colour = (id: string, name: string, label: string, value: string | null) => (
    <Field label={label} htmlFor={id}>
      <input
        id={id}
        name={name}
        maxLength={7}
        dir="ltr"
        defaultValue={value ?? ""}
        placeholder="#efe3d5"
        autoComplete="off"
        aria-describedby="lh-colour-hint"
        className={`${inputClass} w-36`}
      />
    </Field>
  );

  return (
    <>
      <Link
        href={`/t/${slug}/settings`}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {tp("back")}
      </Link>
      <PageHeader title={t("title")} description={t("subtitle")} />
      {saved ? (
        <p role="status" className="mb-6 max-w-3xl rounded-lg bg-good-tint p-3 font-semibold text-good">
          {t("saved")}
        </p>
      ) : null}
      <div className="flex max-w-3xl flex-col gap-6">
        <Card aria-labelledby="lh-logo" className="flex flex-col gap-4">
          <h2 id="lh-logo" className="text-lg font-bold text-ink">
            {t("logo")}
          </h2>
          <p className="text-ink-soft">{t("logoIntro")}</p>
          {data.logo ? (
            // A plain image element: the picture comes from this site's own address, and its size is not known.
            <img
              src={`/t/${slug}/settings/letterhead/logo?v=${data.logo.sha256.slice(0, 12)}`}
              alt={t("logoAlt", { name: data.name })}
              className="max-h-24 max-w-xs rounded border border-line bg-surface p-2"
            />
          ) : (
            <p className="text-muted">{t("logoNone")}</p>
          )}
          <ActionForm
            key={data.logo?.sha256 ?? "none"}
            action={uploadLogo}
            messages={messages}
            className="flex flex-wrap items-end gap-3"
          >
            <input type="hidden" name="slug" value={slug} />
            <Field label={t("logoFile")} htmlFor="lh-logo-file">
              <input
                id="lh-logo-file"
                name="logo"
                type="file"
                required
                accept="image/png,image/jpeg,image/webp"
                className={`${inputClass} py-2`}
              />
            </Field>
            <button type="submit" className={buttonClass("secondary")}>
              {t("logoUpload")}
            </button>
          </ActionForm>
          {data.logo ? (
            <form action={removeLogo}>
              <input type="hidden" name="slug" value={slug} />
              <button type="submit" className={buttonClass("ghost", "text-bad")}>
                {t("logoRemove")}
              </button>
            </form>
          ) : null}
        </Card>

        <ActionForm
          // Starts afresh with the saved values after a save; keeps what was typed when a save was refused.
          key={JSON.stringify(l)}
          action={saveLetterhead}
          messages={messages}
          className="flex flex-col gap-6"
        >
          <input type="hidden" name="slug" value={slug} />
          <Card aria-labelledby="lh-colours" className="flex flex-col gap-4">
            <h2 id="lh-colours" className="text-lg font-bold text-ink">
              {t("colours")}
            </h2>
            <div className="flex flex-wrap gap-4">
              {colour("lh-band", "bandColour", t("bandColour"), l.bandColour)}
              {colour("lh-footer", "footerColour", t("footerColour"), l.footerColour)}
            </div>
            <p id="lh-colour-hint" className="text-sm text-muted">
              {t("colourHint")}
            </p>
          </Card>
          <Card aria-labelledby="lh-contact" className="flex flex-col gap-4">
            <h2 id="lh-contact" className="text-lg font-bold text-ink">
              {t("contact")}
            </h2>
            {text("lh-address", "address", t("address"), l.address, 300)}
            <div className="grid gap-4 sm:grid-cols-2">
              {text("lh-phone", "phone", t("phone"), l.phone, 40, "tel")}
              {text("lh-email", "email", t("email"), l.email, 254, "email")}
            </div>
            {text("lh-website", "website", t("website"), l.website, 120)}
          </Card>
          <Card aria-labelledby="lh-signature" className="flex flex-col gap-4">
            <h2 id="lh-signature" className="text-lg font-bold text-ink">
              {t("signature")}
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              {text("lh-signatory-name", "signatoryName", t("signatoryName"), l.signatoryName, 120)}
              {text("lh-signatory-title", "signatoryTitle", t("signatoryTitle"), l.signatoryTitle, 120)}
            </div>
          </Card>
          <div>
            <button type="submit" className={buttonClass("primary")}>
              {t("save")}
            </button>
          </div>
        </ActionForm>
      </div>
    </>
  );
}
