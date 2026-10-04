import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { buttonClass } from "@designos/ui";
import { getProfileQuiet } from "@/lib/api";
import { getSession } from "@/lib/session";
import { LanguageSwitcher } from "./language-switcher";

export async function Header() {
  const t = await getTranslations("common");
  const ta = await getTranslations("admin");
  const session = await getSession();
  const profile = session ? await getProfileQuiet() : null;
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="text-lg font-semibold text-teal-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
          >
            {t("appName")}
          </Link>
          {profile?.platformRole === "super_admin" ? (
            <nav aria-label={ta("title")}>
              <Link
                href="/admin"
                className="text-sm font-medium text-slate-800 underline-offset-4 hover:underline"
              >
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
