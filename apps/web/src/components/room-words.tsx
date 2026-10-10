"use client";

import { buttonClass, focusRing } from "@designos/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { roomWordsState, suggestRoomWords, type RoomWordsResult } from "@/lib/design-actions";

/** Whether AI can be asked at all here, and how this person answered the notice. */
export interface AiForWords {
  available: boolean;
  consent: "granted" | "declined" | "none";
}

const POLL_MS = 1_500;
const POLL_TIMES = 40;

type State =
  | { kind: "idle" }
  | { kind: "asking" }
  | { kind: "suggested"; words: string }
  | { kind: "message"; key: "byHand" | "allowance" | "slow" | "signIn" };

/**
 * "Suggest words with AI" under a room's notes (Phase 3 S13). The room is sent as it stands in the form; what
 * comes back is shown as a suggestion, and only goes into the notes when the designer says so. Where AI is not
 * on, nothing is shown at all: the notes are written by hand, as before. Nothing here blocks the form.
 */
export function RoomWords({
  slug,
  designId,
  ai,
  roomName,
  room,
  onUse,
}: {
  slug: string;
  designId: string;
  ai: AiForWords;
  roomName: string;
  /** The room as the form has it now. */
  room: () => Record<string, unknown>;
  /** Puts the words into the room's notes. */
  onUse: (words: string) => void;
}) {
  const t = useTranslations("designs.words");
  const [state, setState] = useState<State>({ kind: "idle" });
  // Set when the part of the page goes away, so that a late answer is not written into nothing.
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);

  if (!ai.available) return null;
  if (ai.consent !== "granted")
    return (
      <p className="text-sm text-muted">
        {t("notice")}{" "}
        <Link
          href={`/t/${slug}/settings/ai`}
          className={`font-semibold text-ink underline underline-offset-4 ${focusRing}`}
        >
          {t("noticeLink")}
        </Link>
      </p>
    );

  const show = (result: RoomWordsResult): boolean => {
    if (gone.current) return true;
    if (result.state === "done") setState({ kind: "suggested", words: result.words });
    else if (result.state === "signIn") setState({ kind: "message", key: "signIn" });
    else if (result.state === "byHand")
      setState({ kind: "message", key: result.reason === "allowance_used" ? "allowance" : "byHand" });
    else return false;
    return true;
  };

  const ask = async (): Promise<void> => {
    setState({ kind: "asking" });
    let result = await suggestRoomWords({ slug, designId, room: room() });
    for (let tries = 0; !show(result); tries += 1) {
      if (result.state !== "waiting" || tries >= POLL_TIMES) {
        setState({ kind: "message", key: "slow" });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      if (gone.current) return;
      result = await roomWordsState({ slug, designId, jobId: result.jobId });
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div>
        <button
          type="button"
          className={buttonClass("secondary")}
          disabled={state.kind === "asking"}
          aria-label={`${t("suggest")}: ${roomName}`}
          onClick={() => {
            void ask();
          }}
        >
          {t("suggest")}
        </button>
      </div>
      <div role="status" aria-live="polite" className="flex flex-col gap-2">
        {state.kind === "asking" ? <p className="text-sm text-muted">{t("asking")}</p> : null}
        {state.kind === "message" ? <p className="text-sm font-semibold text-ink">{t(state.key)}</p> : null}
        {state.kind === "suggested" ? (
          <section
            aria-label={t("named", { room: roomName })}
            className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-3"
          >
            <h4 className="text-sm font-bold text-ink">{t("heading")}</h4>
            <p dir="auto" className="text-ink">
              {state.words}
            </p>
            <p className="text-sm text-muted">{t("readFirst")}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={buttonClass("primary")}
                onClick={() => {
                  onUse(state.words);
                  setState({ kind: "idle" });
                }}
              >
                {t("use")}
              </button>
              <button
                type="button"
                className={buttonClass("secondary")}
                onClick={() => {
                  setState({ kind: "idle" });
                }}
              >
                {t("dismiss")}
              </button>
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
