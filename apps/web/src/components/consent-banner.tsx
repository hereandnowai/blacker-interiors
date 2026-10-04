import { buttonClass, Card } from "@designos/ui";
import { isConsentCurrent } from "@designos/config";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { acceptPrivacyNotice } from "@/lib/actions";
import { rawApi } from "@/lib/api";

interface Mine {
  items: { purpose: string; decision: string; textVersion: string }[];
}

/** Shown until the user has granted the current version of the privacy notice. Hidden if the API cannot be reached. */
export async function PrivacyConsentBanner({ slug }: { slug: string }) {
  const result = await rawApi<Mine>("/consents/mine", slug);
  if (result?.status !== 200) return null;
  const latest = (result.body as Mine).items.find((i) => i.purpose === "privacy_notice");
  if (
    isConsentCurrent(
      "privacy_notice",
      latest ? { decision: latest.decision, textVersion: latest.textVersion } : undefined,
    )
  ) {
    return null;
  }
  const t = await getTranslations("consent");
  return (
    <Card className="mb-6 border-teal-200 bg-teal-50" aria-labelledby="consent-title">
      <h2 id="consent-title" className="font-semibold text-slate-900">
        {t("bannerTitle")}
      </h2>
      <p className="mt-1 text-slate-700">{t("bannerBody")}</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Link href="/legal/privacy" className={buttonClass("secondary")}>
          {t("read")}
        </Link>
        <form action={acceptPrivacyNotice}>
          <input type="hidden" name="slug" value={slug} />
          <button type="submit" className={buttonClass("primary")}>
            {t("accept")}
          </button>
        </form>
      </div>
    </Card>
  );
}
