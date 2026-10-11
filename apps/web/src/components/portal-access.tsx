"use client";

import { buttonClass, inputClass } from "@designos/ui";
import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { endPortalAccess, makePortalLink, type PortalAccessState } from "@/lib/portal-access-actions";
import { useFormSubmit } from "@/lib/use-form-submit";

/** How the client stands with the portal, as the API gives it (`GET /clients/:id/portal`). */
export interface PortalAccessView {
  sessions: number;
  lastSeenAt: string | null;
  openLinks: number;
}

/**
 * The staff's side of a client's own page (Phase 3 S9): whether the client is signed in anywhere, a button that
 * makes a sign-in link to send to them, and one that ends their access. The link is shown once, here, to the
 * person who made it; nobody can look it up afterwards.
 */
export function PortalAccess({
  slug,
  clientId,
  access,
  canWrite,
  lastSeen,
}: {
  slug: string;
  clientId: string;
  access: PortalAccessView;
  canWrite: boolean;
  /** `access.lastSeenAt` as the page's language writes a date and time. */
  lastSeen: string | null;
}) {
  const t = useTranslations("portalAccess");
  const [made, make, making] = useActionState<PortalAccessState, FormData>(makePortalLink, {});
  const [ended, end, ending] = useActionState<PortalAccessState, FormData>(endPortalAccess, {});
  const submitMake = useFormSubmit(make);
  const submitEnd = useFormSubmit(end);
  const [copied, setCopied] = useState(false);
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="clientId" value={clientId} />
    </>
  );
  const error = made.error ?? ended.error;
  const until = made.link
    ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
        new Date(made.link.expiresAt),
      )
    : "";
  return (
    <div className="flex flex-col gap-3">
      <p className="text-ink-soft">{t("intro")}</p>
      <ul className="flex flex-col gap-1 text-ink">
        <li>{access.sessions > 0 ? t("signedIn", { count: access.sessions }) : t("notSignedIn")}</li>
        {lastSeen ? <li>{t("lastSeen", { date: lastSeen })}</li> : null}
        {access.openLinks > 0 ? <li>{t("openLinks", { count: access.openLinks })}</li> : null}
      </ul>
      {error ? (
        <p role="alert" className="rounded-lg bg-bad-tint p-3 text-sm font-semibold text-bad">
          {t("errors.generic")}
        </p>
      ) : null}
      {canWrite ? (
        <>
          <form action={make} onSubmit={submitMake} aria-busy={making}>
            {hidden}
            <button type="submit" className={buttonClass("secondary")} disabled={making}>
              {t("make")}
            </button>
          </form>
          {made.link ? (
            <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-3">
              <label htmlFor="portal-link" className="text-sm font-semibold text-ink">
                {t("link")}
              </label>
              <input
                id="portal-link"
                readOnly
                dir="ltr"
                value={made.link.url}
                onFocus={(event) => {
                  event.currentTarget.select();
                }}
                className={`${inputClass} font-mono text-sm`}
              />
              <p className="text-sm text-ink-soft">{t("linkHint", { date: until })}</p>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className={buttonClass("secondary")}
                  onClick={() => {
                    void navigator.clipboard.writeText(made.link?.url ?? "").then(
                      () => {
                        setCopied(true);
                      },
                      () => undefined,
                    );
                  }}
                >
                  {t("copy")}
                </button>
                <span role="status" aria-live="polite" className="text-sm text-ink-soft">
                  {copied ? t("copied") : ""}
                </span>
              </div>
            </div>
          ) : null}
          {access.sessions > 0 || access.openLinks > 0 ? (
            <form action={end} onSubmit={submitEnd} aria-busy={ending} className="flex flex-col gap-1">
              {hidden}
              <div>
                <button type="submit" className={buttonClass("ghost")} disabled={ending}>
                  {t("end")}
                </button>
              </div>
              <p className="text-sm text-ink-soft">{t("endHint")}</p>
            </form>
          ) : null}
          <div role="status" aria-live="polite">
            {ended.ended ? <p className="font-semibold text-ink">{t("ended")}</p> : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
