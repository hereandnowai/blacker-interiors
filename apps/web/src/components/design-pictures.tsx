"use client";

import { buttonClass, inputClass } from "@designos/ui";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { addDesignPicture, arrangeDesignPictures, removeDesignPicture } from "@/lib/design-actions";
import {
  DESIGN_PICTURE_ERRORS,
  DESIGN_PICTURE_MAX_BYTES,
  DESIGN_PICTURES_MAX,
  type DesignPicture,
  type DesignPicturesResult,
} from "@/lib/designs";

/** What a picture's page is called when nothing else is said: its file's name without the ending. */
const titleOf = (fileName: string): string =>
  fileName
    .replace(/\.[A-Za-z0-9]{1,5}$/, "")
    .replace(/[_\s]+/g, " ")
    .trim()
    .slice(0, 120);

/**
 * The pictures of a draft design (Phase 3 V1): the designer's renders of the rooms. Several are chosen at once
 * and sent one after another; each gets a page of the deck, called what is written beside it. The list is put
 * in order, named, and a picture is left out of the deck or removed; the order, the names and what is left out
 * are kept with "Save the pictures".
 */
export function DesignPictures({
  slug,
  projectId,
  designId,
  pictures,
}: {
  slug: string;
  projectId: string;
  designId: string;
  pictures: DesignPicture[];
}) {
  const t = useTranslations("designs.pictures");
  const router = useRouter();
  const [list, setList] = useState(pictures);
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const base = `/t/${slug}/projects/${projectId}/designs/${designId}`;
  const place = { slug, projectId, designId };

  /** True when the change went through; otherwise the reason is shown, or the reader signs in again. */
  const settled = (result: DesignPicturesResult): boolean => {
    if (result.signIn) {
      window.location.assign(`/auth/login?returnTo=${encodeURIComponent(base)}`);
      return false;
    }
    if (!result.ok) {
      setProblem(result.problem ?? "generic");
      return false;
    }
    return true;
  };
  const change = (next: DesignPicture[]): void => {
    setList(next);
    setChanged(true);
    setDone(null);
  };
  const move = (from: number, to: number): void => {
    const next = [...list];
    const [picked] = next.splice(from, 1);
    if (!picked) return;
    next.splice(to, 0, picked);
    change(next);
  };

  const add = async (): Promise<void> => {
    const files = [...(chooser.current?.files ?? [])];
    if (files.length === 0) {
      setProblem("file_missing");
      return;
    }
    setProblem(null);
    setDone(null);
    if (list.length + files.length > DESIGN_PICTURES_MAX) {
      setProblem("too_many_pictures");
      return;
    }
    if (files.some((file) => file.size > DESIGN_PICTURE_MAX_BYTES)) {
      setProblem("too_large");
      return;
    }
    if (files.some((file) => file.type !== "image/jpeg" && file.type !== "image/png")) {
      setProblem("file_kind");
      return;
    }
    let sent = 0;
    for (const file of files) {
      setBusy(t("adding", { n: sent + 1, count: files.length }));
      const form = new FormData();
      form.set("slug", slug);
      form.set("projectId", projectId);
      form.set("designId", designId);
      form.set("title", titleOf(file.name));
      form.set("picture", file);
      if (!settled(await addDesignPicture(form))) break;
      sent += 1;
    }
    setBusy(null);
    if (chooser.current) chooser.current.value = "";
    if (sent > 0) {
      setDone(t("added", { count: sent }));
      // The list comes back from the server with the new pictures at its end.
      router.refresh();
    }
  };

  const save = async (): Promise<void> => {
    setProblem(null);
    setDone(null);
    if (list.some((picture) => picture.title.trim() === "")) {
      setProblem("title");
      return;
    }
    setBusy(t("saving"));
    const ok = settled(
      await arrangeDesignPictures({
        ...place,
        pictures: list.map((picture) => ({
          id: picture.id,
          title: picture.title,
          inDeck: picture.inDeck,
        })),
      }),
    );
    setBusy(null);
    if (!ok) return;
    setChanged(false);
    setDone(t("saved"));
    router.refresh();
  };

  const remove = async (picture: DesignPicture): Promise<void> => {
    setProblem(null);
    setDone(null);
    setBusy(t("removing"));
    const ok = settled(await removeDesignPicture({ ...place, pictureId: picture.id }));
    setBusy(null);
    if (!ok) return;
    setList((now) => now.filter((other) => other.id !== picture.id));
    setDone(t("removed", { title: picture.title }));
    router.refresh();
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-3xl text-ink-soft">{t("intro", { max: DESIGN_PICTURES_MAX })}</p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="design-pictures-files" className="text-sm font-semibold text-ink">
            {t("choose")}
          </label>
          <input
            ref={chooser}
            id="design-pictures-files"
            type="file"
            multiple
            accept="image/jpeg,image/png"
            className={`${inputClass} py-2`}
          />
        </div>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => {
            void add();
          }}
          className={buttonClass("secondary")}
        >
          {t("add")}
        </button>
      </div>
      <p role="status" className="min-h-6 text-sm text-ink-soft">
        {busy ?? done ?? ""}
      </p>
      {problem ? (
        <p role="alert" className="rounded-lg bg-bad-tint p-3 font-semibold text-bad">
          {t(
            `errors.${(DESIGN_PICTURE_ERRORS as readonly string[]).includes(problem) ? problem : "generic"}`,
          )}
        </p>
      ) : null}

      {list.length === 0 ? (
        <p className="text-muted">{t("none")}</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {list.map((picture, i) => {
            const n = i + 1;
            return (
              <li
                key={picture.id}
                className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface p-3"
              >
                <img
                  src={`${base}/pictures/${picture.id}`}
                  alt={t("alt", { title: picture.title })}
                  loading="lazy"
                  className="h-24 w-32 rounded-lg border border-line object-cover"
                />
                <div className="flex min-w-52 flex-1 flex-col gap-1">
                  <label htmlFor={`design-picture-${picture.id}`} className="text-sm font-semibold text-ink">
                    {t("name", { n })}
                  </label>
                  <input
                    id={`design-picture-${picture.id}`}
                    value={picture.title}
                    maxLength={120}
                    autoComplete="off"
                    dir="auto"
                    aria-invalid={picture.title.trim() === "" || undefined}
                    onChange={(event) => {
                      change(
                        list.map((other) =>
                          other.id === picture.id ? { ...other, title: event.target.value } : other,
                        ),
                      );
                    }}
                    className={inputClass}
                  />
                  <span className="text-sm text-muted">
                    <bdi>{picture.fileName}</bdi>
                  </span>
                </div>
                <label className="flex min-h-11 items-center gap-2 text-ink">
                  <input
                    type="checkbox"
                    checked={picture.inDeck}
                    aria-label={t("inDeckNamed", { n })}
                    onChange={(event) => {
                      change(
                        list.map((other) =>
                          other.id === picture.id ? { ...other, inDeck: event.target.checked } : other,
                        ),
                      );
                    }}
                    className="size-5"
                  />
                  <span aria-hidden="true">{t("inDeck")}</span>
                </label>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={i === 0 || busy !== null}
                    onClick={() => {
                      move(i, i - 1);
                    }}
                    className={buttonClass("ghost")}
                  >
                    {t("up", { n })}
                  </button>
                  <button
                    type="button"
                    disabled={i === list.length - 1 || busy !== null}
                    onClick={() => {
                      move(i, i + 1);
                    }}
                    className={buttonClass("ghost")}
                  >
                    {t("down", { n })}
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => {
                      void remove(picture);
                    }}
                    className={buttonClass("ghost")}
                  >
                    {t("remove", { n })}
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {list.length > 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={busy !== null || !changed}
            onClick={() => {
              void save();
            }}
            className={buttonClass("primary")}
          >
            {t("save")}
          </button>
          {changed ? <span className="text-sm text-ink-soft">{t("unsaved")}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
