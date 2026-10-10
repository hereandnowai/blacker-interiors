import { buttonClass, focusRing } from "@designos/ui";
import {
  Bell,
  Contact,
  Factory,
  FolderKanban,
  LayoutDashboard,
  Package,
  Receipt,
  ScrollText,
  SlidersHorizontal,
  Truck,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { CSSProperties, ReactNode } from "react";
import { getProfileQuiet } from "@/lib/api";
import { LanguageSwitcher } from "./language-switcher";
import { PrivacyFooter } from "./site-frame";

const ICONS = {
  dashboard: LayoutDashboard,
  leads: UserPlus,
  clients: Contact,
  projects: FolderKanban,
  catalog: Package,
  invoices: Receipt,
  buying: Truck,
  production: Factory,
  settings: SlidersHorizontal,
  audit: ScrollText,
} as const satisfies Record<string, LucideIcon>;

export interface ShellLink {
  href: string;
  label: string;
  icon: keyof typeof ICONS;
}

/** A section stays highlighted on its sub-pages (a lead, the board); the dashboard only on its own page. */
const isCurrent = (link: ShellLink, path: string): boolean =>
  path === link.href || (link.icon !== "dashboard" && path.startsWith(`${link.href}/`));

/** First letter of the workspace name, used as its mark until the workspace uploads a logo. */
const initialOf = (name: string): string => Array.from(name.trim())[0]?.toLocaleUpperCase() ?? "";

function WorkspaceMark({ name }: { name: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-base font-bold text-on-accent"
    >
      {initialOf(name)}
    </span>
  );
}

/**
 * Workspace chrome: a sidebar from the `md` breakpoint (at the inline start, so it sits on the right in RTL) and a bottom
 * bar below it. Both render the same links; only one is displayed at a time, so assistive technology sees one navigation.
 * `accent` is the workspace's own brand colour; when absent the platform accent from globals.css applies.
 */
export async function AppShell({
  workspaceName,
  links,
  currentPath,
  accent,
  notifications,
  children,
}: {
  workspaceName: string;
  links: ShellLink[];
  currentPath: string;
  accent?: string | null;
  /** The bell: where the person's notifications are, and how many they have not read. */
  notifications?: { href: string; unread: number };
  children: ReactNode;
}) {
  const t = await getTranslations("common");
  const tn = await getTranslations("notifications");
  const ta = await getTranslations("admin");
  const profile = await getProfileQuiet();
  const style = accent ? ({ "--color-accent": accent } as CSSProperties) : undefined;
  return (
    <div style={style} className="min-h-dvh md:flex">
      <aside className="hidden w-60 shrink-0 flex-col gap-5 border-e border-line bg-surface p-4 md:sticky md:top-0 md:flex md:h-dvh md:overflow-y-auto">
        <div className="flex items-center gap-2.5 px-1">
          <WorkspaceMark name={workspaceName} />
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-semibold text-ink">{workspaceName}</span>
            <span className="text-xs text-muted">{t("workspace")}</span>
          </div>
        </div>
        <nav aria-label={workspaceName}>
          <ul className="flex flex-col gap-0.5">
            {links.map((l) => {
              const Icon = ICONS[l.icon];
              const active = isCurrent(l, currentPath);
              return (
                <li key={l.href}>
                  <Link
                    href={l.href}
                    aria-current={active ? "page" : undefined}
                    className={`flex min-h-11 items-center gap-3 rounded-lg px-3 text-[0.9375rem] ${focusRing} ${
                      active ? "bg-tint font-semibold text-accent" : "font-medium text-ink-soft hover:bg-tint"
                    }`}
                  >
                    <Icon aria-hidden="true" className="size-5 shrink-0" />
                    {l.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-b border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-7">
            <div className="flex min-w-0 items-center gap-2.5 md:hidden">
              <WorkspaceMark name={workspaceName} />
              <span className="truncate font-semibold text-ink">{workspaceName}</span>
            </div>
            <div className="hidden md:block">
              {profile?.platformRole === "super_admin" ? (
                <Link href="/admin" className={buttonClass("ghost")}>
                  {ta("title")}
                </Link>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {notifications ? (
                <Link
                  href={notifications.href}
                  aria-current={currentPath === notifications.href ? "page" : undefined}
                  aria-label={
                    notifications.unread > 0 ? tn("bellUnread", { count: notifications.unread }) : tn("bell")
                  }
                  className={`relative flex size-11 items-center justify-center rounded-lg text-ink-soft hover:bg-tint ${focusRing}`}
                >
                  <Bell aria-hidden="true" className="size-5" />
                  {notifications.unread > 0 ? (
                    <span
                      aria-hidden="true"
                      className="absolute end-1 top-1 min-w-5 rounded-full bg-accent px-1 text-center text-xs leading-5 font-semibold text-on-accent"
                    >
                      {notifications.unread > 99 ? "99+" : notifications.unread}
                    </span>
                  ) : null}
                </Link>
              ) : null}
              <LanguageSwitcher />
              <form action="/auth/logout" method="post">
                <button type="submit" className={buttonClass("secondary")}>
                  {t("signOut")}
                </button>
              </form>
            </div>
          </div>
        </header>
        <main id="main" className="w-full max-w-6xl flex-1 px-4 py-7 sm:px-7">
          {children}
        </main>
        <div className="pb-20 md:pb-0">
          <PrivacyFooter className="px-4 sm:px-7" />
        </div>
      </div>

      <nav
        aria-label={workspaceName}
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface md:hidden"
      >
        <ul className="flex justify-around">
          {links.map((l) => {
            const Icon = ICONS[l.icon];
            const active = isCurrent(l, currentPath);
            return (
              <li key={l.href} className="min-w-0 flex-1">
                <Link
                  href={l.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-xs ${focusRing} ${
                    active ? "font-semibold text-accent" : "font-medium text-ink-soft"
                  }`}
                >
                  <Icon aria-hidden="true" className="size-5 shrink-0" />
                  <span className="max-w-full truncate">{l.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
