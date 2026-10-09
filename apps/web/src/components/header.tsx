import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { buttonClass, focusRing } from "@designos/ui";
import { getProfileQuiet } from "@/lib/api";
import { getSession } from "@/lib/session";
import { LanguageSwitcher } from "./language-switcher";

export async function Header() {
  const t = await getTranslations("common");
  const ta = await getTranslations("admin");
  const session = await getSession();
  const profile = session ? await getProfileQuiet() : null;
  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-4">
          <Link href="/" className={`rounded text-lg font-bold tracking-tight text-accent ${focusRing}`}>
            {t("appName")}
          </Link>
          {profile?.platformRole === "super_admin" ? (
            <nav aria-label={ta("title")}>
              <Link href="/admin" className={buttonClass("ghost")}>
                {ta("title")}
              </Link>
            </nav>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <LanguageSwitcher />
          {session ? (
            <form action="/auth/logout" method="post">
              <button type="submit" className={buttonClass("secondary")}>
                {t("signOut")}
              </button>
            </form>
          ) : (
            <a href="/auth/login" className={buttonClass("primary")}>
              {t("signIn")}
            </a>
          )}
        </div>
      </div>
    </header>
  );
}
