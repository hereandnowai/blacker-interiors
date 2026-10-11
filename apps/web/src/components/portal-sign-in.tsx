"use client";

import { buttonClass } from "@designos/ui";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { portalSignIn } from "@/lib/portal-actions";

type State =
  | { kind: "reading" }
  | { kind: "ready"; token: string }
  | { kind: "busy" }
  | { kind: "problem"; key: "noToken" | "notGood" | "tooMany" | "unavailable" };

/**
 * The page a client's link opens (Phase 3 S9). The link's secret sits after the "#", which browsers never send
 * to a server and never put into a "Referer": it is read here, taken out of the address bar, and only traded
 * for a session when the client presses the button. So a link that a chat program or a scanner merely looks at
 * is not spent by that.
 */
export function PortalSignIn({ slug, workspace }: { slug: string; workspace: string }) {
  const t = useTranslations("portal.signIn");
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: "reading" });

  useEffect(() => {
    const token = window.location.hash.replace(/^#/, "");
    if (/^[A-Za-z0-9_-]{43}$/.test(token)) {
      window.history.replaceState(null, "", window.location.pathname);
      setState({ kind: "ready", token });
    } else setState({ kind: "problem", key: "noToken" });
  }, []);

  const signIn = async (token: string): Promise<void> => {
    setState({ kind: "busy" });
    const result = await portalSignIn({ slug, token }).catch(
      () => ({ ok: false, problem: "unavailable" }) as const,
    );
    if (result.ok) {
      router.replace(`/portal/${slug}`);
      router.refresh();
    } else setState({ kind: "problem", key: result.problem });
  };

  return (
    <div className="flex flex-col gap-4">
      {state.kind === "ready" || state.kind === "busy" ? (
        <>
          <p className="text-ink">{t("intro", { workspace })}</p>
          <div>
            <button
              type="button"
              className={buttonClass("primary")}
              disabled={state.kind === "busy"}
              onClick={() => {
                if (state.kind === "ready") void signIn(state.token);
              }}
            >
              {t("button")}
            </button>
          </div>
        </>
      ) : null}
      <div role="status" aria-live="polite">
        {state.kind === "busy" ? <p className="text-muted">{t("busy")}</p> : null}
      </div>
      {state.kind === "problem" ? (
        <p role="alert" className="rounded-lg bg-warn-tint p-3 font-semibold text-ink">
          {t(state.key)}
        </p>
      ) : null}
    </div>
  );
}
