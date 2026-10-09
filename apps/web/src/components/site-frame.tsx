import { focusRing } from "@designos/ui";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Header } from "./header";

export async function PrivacyFooter({ className = "" }: { className?: string }) {
  const t = await getTranslations("legal");
  return (
    <footer className={`pb-8 text-sm ${className}`}>
      <a href="/legal/privacy" className={`rounded text-ink-soft underline underline-offset-4 ${focusRing}`}>
        {t("privacyTitle")}
      </a>
    </footer>
  );
}

/** Chrome for pages outside a workspace: landing, workspace picker, legal pages, platform administration, error pages. */
export function SiteFrame({ children }: { children: ReactNode }) {
  return (
    <>
      <Header />
      <main id="main" className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
        {children}
      </main>
      <PrivacyFooter className="mx-auto w-full max-w-6xl px-4 sm:px-6" />
    </>
  );
}
