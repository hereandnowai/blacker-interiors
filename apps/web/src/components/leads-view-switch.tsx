import { focusRing } from "@designos/ui";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

/** Board or list: two links styled as a segmented control; the current view is marked for assistive technology. */
export async function LeadsViewSwitch({ slug, current }: { slug: string; current: "board" | "list" }) {
  const t = await getTranslations("leads");
  const views = [
    { key: "board", href: `/t/${slug}/leads/board`, label: t("viewBoard") },
    { key: "list", href: `/t/${slug}/leads`, label: t("viewList") },
  ] as const;
  return (
    <nav aria-label={t("view")} className="flex rounded-lg border border-line-strong bg-surface p-0.5">
      {views.map((view) => (
        <Link
          key={view.key}
          href={view.href}
          aria-current={view.key === current ? "page" : undefined}
          className={`inline-flex min-h-10 items-center rounded-md px-3.5 text-sm ${focusRing} ${
            view.key === current
              ? "bg-tint font-semibold text-ink"
              : "font-medium text-ink-soft hover:bg-tint"
          }`}
        >
          {view.label}
        </Link>
      ))}
    </nav>
  );
}
