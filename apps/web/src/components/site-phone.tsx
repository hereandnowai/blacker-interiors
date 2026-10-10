"use client";

import { Badge, buttonClass, focusRing, inputClass } from "@designos/ui";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from "react";
import { shrinkPhoto } from "@/lib/shrink-photo";
import {
  freshest,
  newId,
  outcomeOf,
  SITE_SHELL,
  supersededBy,
  withWaiting,
  type OutboxItem,
  type Queued,
  type SitePack,
  type SiteWorker,
} from "@/lib/site-outbox";
import { blobOf, dequeue, enqueue, listQueue, loadPack, markFailed, savePack } from "@/lib/site-store";

const STATUSES = ["present", "half_day", "absent"] as const;
const RESULTS = ["pass", "fail", "na"] as const;
const SPARE_ROWS = 4;
const PHOTO_MAX_BYTES = 10_000_000;

const id = (): string => newId((bytes) => crypto.getRandomValues(bytes));
const text = (data: FormData, key: string): string => {
  const v = data.get(key);
  return typeof v === "string" ? v.trim() : "";
};
const all = (data: FormData, key: string): string[] =>
  data.getAll(key).map((v) => (typeof v === "string" ? v.trim() : ""));

/**
 * The site page for a phone (PRD M13 "offline PWA", Phase 5 S9; P5-Q14): today's log with photos, attendance,
 * the tasks under way, snags and open inspections of the projects one is on. What is entered is kept on the phone first and sent
 * when there is a signal, in the order it was entered; the server takes each entry once however often it is
 * sent. The screen shows what the server knew with everything that still waits laid over it.
 */
export function SitePhone({
  slug,
  user,
  dateLocale,
  initial,
  project,
}: {
  slug: string;
  /** How dates are written in the reader's language (a BCP 47 tag). */
  dateLocale: string;
  /** Who is signed in: what the phone keeps is kept for this person in this workspace. */
  user: string;
  /** What the server knows now; null when the page was opened without a signal. */
  initial: SitePack | null;
  /** A project asked for by the address, to start on. */
  project: string | null;
}) {
  const t = useTranslations("sitePhone");
  const ts = useTranslations("site");
  const ti = useTranslations("siteItems");
  const tn = useTranslations("inspections");
  const [pack, setPack] = useState<SitePack | null>(initial);
  const [queue, setQueue] = useState<Queued[]>([]);
  const [ready, setReady] = useState(false);
  const [broken, setBroken] = useState(false);
  const [online, setOnline] = useState(true);
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState<string>(project ?? initial?.projects[0]?.id ?? "");
  const [notice, setNotice] = useState("");
  const [shrinking, setShrinking] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const sending = useRef(false);
  const again = useRef(false);
  const syncAgain = useRef<() => Promise<void>>(() => Promise.resolve());
  const owner = `${slug}:${user}`;

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const res = await fetch(`/t/${slug}/site/pack${project ? `?project=${project}` : ""}`, {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return;
      const fresh = (await res.json()) as SitePack;
      setPack(fresh);
      await savePack(owner, fresh);
    } catch {
      // No signal: what the phone has stays.
    }
  }, [slug, owner, project]);

  /** Sends what waits, oldest first. Stops at the first entry that has to wait; skips what was refused. */
  const sync = useCallback(async (): Promise<void> => {
    if (sending.current) {
      // Something was entered while the rest was on its way: one more round when this one is done.
      again.current = true;
      return;
    }
    sending.current = true;
    setBusy(true);
    let sent = 0;
    try {
      for (const entry of await listQueue(owner)) {
        if (entry.failed) continue;
        let status = 0;
        let code = "refused";
        try {
          const headers: Record<string, string> = { "x-designos-sync": "1" };
          let body: BodyInit;
          if (entry.item.kind === "photo") {
            const blob = await blobOf(entry.item.photoId);
            const form = new FormData();
            form.set("item", JSON.stringify(entry.item));
            if (blob) form.set("file", blob, entry.item.name);
            body = form;
          } else {
            headers["Content-Type"] = "application/json";
            body = JSON.stringify(entry.item);
          }
          const res = await fetch(`/t/${slug}/site/sync`, { method: "POST", headers, body });
          status = res.status;
          code = ((await res.json().catch(() => null)) as { code?: string } | null)?.code ?? "refused";
        } catch {
          status = 0;
        }
        const outcome = outcomeOf(status);
        setSignedOut(status === 401);
        if (outcome === "retry") break;
        if (outcome === "sent") {
          await dequeue(entry);
          sent += 1;
        } else await markFailed(entry, code);
      }
      setQueue(await listQueue(owner));
      if (sent > 0) {
        await refresh();
        setNotice(t("sentNotice", { count: sent }));
      }
    } catch {
      setBroken(true);
    } finally {
      sending.current = false;
      setBusy(false);
    }
    if (again.current) {
      again.current = false;
      await syncAgain.current();
    }
  }, [slug, owner, refresh, t]);
  syncAgain.current = sync;

  /**
   * Keeps the page itself and what it is built from, so that it opens without a signal from the first visit on:
   * the service worker only sees what is fetched after it has started.
   */
  const keepShell = useCallback(async (): Promise<void> => {
    if (!("serviceWorker" in navigator) || !("caches" in window)) return;
    try {
      await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const cache = await caches.open(SITE_SHELL);
      const prefix = `${location.origin}/_next/static/`;
      // What the page is built from: what this visit fetched, what the page holds, and what its kept copy names.
      const built = new Set<string>([
        ...performance.getEntriesByType("resource").map((entry) => entry.name),
        ...[...document.querySelectorAll<HTMLScriptElement>("script[src]")].map((el) => el.src),
        ...[...document.querySelectorAll<HTMLLinkElement>("link[href]")].map((el) => el.href),
      ]);
      // The kept copy is renewed on every visit with a signal, so that it does not grow old.
      const res = await fetch(location.href, { headers: { Accept: "text/html" } });
      if (res.ok && !res.redirected) {
        const html = await res.clone().text();
        for (const named of html.matchAll(/\/_next\/static\/[^"'\\\s<>)]+/g))
          built.add(new URL(named[0], location.origin).href);
        await cache.put(location.pathname, res);
      }
      await Promise.all(
        [...built]
          .filter((name) => name.startsWith(prefix))
          .map(async (name) => {
            if (!(await cache.match(name))) await cache.add(name).catch(() => undefined);
          }),
      );
    } catch {
      // The page still works while there is a signal.
    }
  }, []);

  useEffect(() => {
    const page = { open: true };
    void (async () => {
      try {
        const kept = freshest(initial, await loadPack(owner));
        if (initial && kept === initial) await savePack(owner, initial);
        const waiting = await listQueue(owner);
        if (!page.open) return;
        setPack(kept);
        setQueue(waiting);
        setChosen((now) => (now === "" ? (kept?.projects[0]?.id ?? "") : now));
        setReady(true);
        if (navigator.onLine && waiting.some((entry) => !entry.failed)) void sync();
      } catch {
        if (page.open) {
          setBroken(true);
          setReady(true);
        }
      }
    })();
    void keepShell();
    const up = (): void => {
      setOnline(true);
      void sync();
    };
    const down = (): void => {
      setOnline(false);
    };
    setOnline(navigator.onLine);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      page.open = false;
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
    // Once, when the page opens: what follows is driven by the events above.
  }, []);

  /** Keeps an entry on the phone, shows it, and sends it if there is a signal. */
  const add = async (item: OutboxItem, blob?: Blob): Promise<void> => {
    try {
      const replaces = supersededBy(await listQueue(owner), item);
      await enqueue(owner, item, { replaces, ...(blob ? { blob } : {}) });
      setQueue(await listQueue(owner));
      setNotice(t("kept"));
      if (navigator.onLine) void sync();
    } catch {
      setBroken(true);
    }
  };

  if (!ready) return <p className="text-muted">{t("loading")}</p>;
  const view = pack ? withWaiting(pack, queue) : null;
  const waiting = queue.filter((entry) => !entry.failed);
  const refused = queue.filter((entry) => entry.failed);
  const status = (
    <div className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface p-4">
      <Badge tone={online ? "good" : "warn"}>{t(online ? "online" : "offline")}</Badge>
      <p role="status" className="min-w-0 flex-1 text-ink">
        {waiting.length > 0
          ? t("waiting", { count: waiting.length })
          : refused.length > 0
            ? t("refusedCount", { count: refused.length })
            : t("allSent")}
      </p>
      <button
        type="button"
        disabled={!online || busy || waiting.length === 0}
        onClick={() => void sync()}
        className={buttonClass("secondary")}
      >
        {busy ? t("sending") : t("sendNow")}
      </button>
    </div>
  );
  if (!view)
    return (
      <>
        {status}
        <p className="text-muted">{t("nothingKept")}</p>
      </>
    );
  const current = view.projects.find((p) => p.id === chosen) ?? view.projects[0];
  if (!current)
    return (
      <>
        {status}
        <p className="text-muted">{t("noProjects")}</p>
      </>
    );
  const canWrite = view.canWrite && !broken;
  const waits = (kind: OutboxItem["kind"], match?: (item: OutboxItem) => boolean): boolean =>
    waiting.some(
      ({ item }) => item.kind === kind && item.projectId === current.id && (match?.(item) ?? true),
    );
  const pending = <Badge tone="warn">{t("pending")}</Badge>;
  const days = new Intl.DateTimeFormat(dateLocale, { dateStyle: "medium", timeZone: "UTC" });
  const dayOf = (on: string): string => days.format(new Date(`${on}T00:00:00Z`));

  const saveLog = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const workDone = text(data, "workDone").slice(0, 4000);
    if (workDone === "") {
      setNotice(ts("errors.workDone"));
      return;
    }
    void add({
      kind: "log",
      projectId: current.id,
      date: view.today,
      workDone,
      problems: text(data, "problems").slice(0, 2000) || null,
      planNext: text(data, "planNext").slice(0, 2000) || null,
    });
  };

  const addPhotos = async (input: HTMLInputElement): Promise<void> => {
    const files = [...(input.files ?? [])];
    if (files.length === 0) return;
    setShrinking(true);
    try {
      for (const file of files) {
        const smaller = await shrinkPhoto(file);
        if (smaller.size > PHOTO_MAX_BYTES) {
          setNotice(ts("photos.problems.too_large"));
          continue;
        }
        await add(
          { kind: "photo", projectId: current.id, date: view.today, photoId: id(), name: smaller.name },
          smaller,
        );
      }
    } finally {
      input.value = "";
      setShrinking(false);
    }
  };

  const saveAttendance = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const names = all(data, "name");
    const trades = all(data, "trade");
    const marks = all(data, "status");
    const rates = all(data, "dailyRate");
    const notes = all(data, "note");
    const workers: SiteWorker[] = [];
    const seen = new Set<string>();
    for (const [i, name] of names.entries()) {
      const mark = STATUSES.find((s) => s === marks[i]);
      if (name === "" || !mark) continue;
      if (seen.has(name.toLowerCase())) {
        setNotice(ts("errors.worker_twice"));
        return;
      }
      seen.add(name.toLowerCase());
      const rate = (rates[i] ?? "").replace(/,/g, "");
      if (rate !== "" && !/^\d{1,9}(\.\d{1,3})?$/.test(rate)) {
        setNotice(ts("errors.rate"));
        return;
      }
      workers.push({
        name: name.slice(0, 120),
        trade: (trades[i] ?? "").slice(0, 60) || null,
        status: mark,
        dailyRate: rate || null,
        note: (notes[i] ?? "").slice(0, 300) || null,
      });
    }
    void add({ kind: "attendance", projectId: current.id, date: view.today, workers });
  };

  const raiseSnag = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const title = text(data, "title").slice(0, 200);
    if (title === "") {
      setNotice(ti("errors.title"));
      return;
    }
    void add({
      kind: "snag",
      projectId: current.id,
      id: id(),
      title,
      location: text(data, "location").slice(0, 120) || null,
    });
    form.reset();
  };

  const saveAnswers = (
    inspectionId: string,
    points: { id: string }[],
    event: SyntheticEvent<HTMLFormElement>,
  ): void => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void add({
      kind: "answers",
      projectId: current.id,
      inspectionId,
      points: points.map((point) => ({
        id: point.id,
        result: RESULTS.find((r) => r === text(data, `result-${point.id}`)) ?? null,
        note: text(data, `note-${point.id}`).slice(0, 1000) || null,
      })),
    });
  };

  const rows = [
    ...current.attendance,
    ...current.known.map((w) => ({ ...w, status: "", note: null as string | null })),
    ...Array.from({ length: SPARE_ROWS }, () => ({
      name: "",
      trade: null as string | null,
      status: "",
      dailyRate: null as string | null,
      note: null as string | null,
    })),
  ];
  const card = "flex flex-col gap-3 rounded-xl border border-line bg-surface p-4";
  const heading = "flex flex-wrap items-center gap-2 text-lg font-bold text-ink";

  return (
    <>
      {status}
      <p aria-live="polite" className="mb-3 min-h-6 text-sm font-semibold text-ink-soft">
        {notice}
      </p>
      {broken ? (
        <p role="alert" className="mb-4 rounded-lg bg-bad-tint p-3 text-sm font-semibold text-bad">
          {t("storeBroken")}
        </p>
      ) : null}
      {signedOut ? (
        <p
          role="alert"
          className="mb-4 rounded-lg border border-warn bg-warn-tint p-3 text-sm font-semibold text-ink"
        >
          {t("signedOut")}{" "}
          <a href={`/t/${slug}/site`} className={`rounded underline underline-offset-4 ${focusRing}`}>
            {t("signIn")}
          </a>
        </p>
      ) : null}
      {refused.length > 0 ? (
        <div role="alert" className="mb-4 rounded-lg bg-bad-tint p-3 text-sm text-bad">
          <p className="font-semibold">{t("refused.title")}</p>
          <ul className="mt-1 list-disc ps-5">
            {refused.map((entry) => (
              <li key={entry.key} className="mt-1">
                {t(`kinds.${entry.item.kind}`)}{" "}
                <button
                  type="button"
                  onClick={() => {
                    void dequeue(entry)
                      .then(() => listQueue(owner))
                      .then(setQueue)
                      .catch(() => {
                        setBroken(true);
                      });
                  }}
                  aria-label={t("refused.removeThis", { what: t(`kinds.${entry.item.kind}`) })}
                  className={`rounded font-semibold underline underline-offset-4 ${focusRing}`}
                >
                  {t("refused.remove")}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {view.projects.length > 1 ? (
        <div className="mb-5 flex flex-col gap-1">
          <label htmlFor="phone-project" className="text-sm font-semibold text-ink">
            {t("project")}
          </label>
          <select
            id="phone-project"
            value={current.id}
            onChange={(event) => {
              setChosen(event.target.value);
            }}
            className={`${inputClass} max-w-md`}
          >
            {view.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <p className="mb-5 font-semibold text-ink">{current.name}</p>
      )}
      <p className="mb-4 text-ink-soft">
        {t("day", {
          date: new Intl.DateTimeFormat(dateLocale, { dateStyle: "full", timeZone: "UTC" }).format(
            new Date(`${view.today}T00:00:00Z`),
          ),
        })}
      </p>
      {view.canWrite ? null : <p className="mb-4 text-ink-soft">{t("readOnly")}</p>}

      <div key={current.id} className="flex max-w-3xl flex-col gap-5">
        <section aria-labelledby="phone-log" className={card}>
          <h2 id="phone-log" className={heading}>
            {t("log.title")}
            {waits("log") ? pending : null}
          </h2>
          <form key={JSON.stringify(current.log)} onSubmit={saveLog} className="flex flex-col gap-3">
            {(
              [
                ["workDone", ts("log.workDone"), current.log?.workDone ?? "", 4, 4000],
                ["problems", ts("log.problems"), current.log?.problems ?? "", 2, 2000],
                ["planNext", ts("log.planNext"), current.log?.planNext ?? "", 2, 2000],
              ] as const
            ).map(([name, label, value, lines, max]) => (
              <div key={name} className="flex flex-col gap-1">
                <label htmlFor={`phone-${name}`} className="text-sm font-semibold text-ink">
                  {label}
                </label>
                <textarea
                  id={`phone-${name}`}
                  name={name}
                  rows={lines}
                  maxLength={max}
                  defaultValue={value}
                  readOnly={!canWrite}
                  className={inputClass}
                />
              </div>
            ))}
            {canWrite ? (
              <div>
                <button type="submit" className={buttonClass("primary")}>
                  {ts("log.save")}
                </button>
              </div>
            ) : null}
          </form>
        </section>

        <section aria-labelledby="phone-photos" className={card}>
          <h2 id="phone-photos" className={heading}>
            {ts("photos.title")}
            {waits("photo") ? pending : null}
          </h2>
          <p className="text-ink">{t("photos.count", { count: current.photos })}</p>
          {!canWrite ? null : current.log ? (
            <div className="flex flex-col gap-1">
              <label htmlFor="phone-photo-files" className="text-sm font-semibold text-ink">
                {ts("photos.choose")}
              </label>
              <input
                id="phone-photo-files"
                type="file"
                multiple
                accept="image/jpeg,image/png"
                disabled={shrinking}
                onChange={(event) => void addPhotos(event.currentTarget)}
                className={`${inputClass} py-2`}
              />
              <p className="text-sm text-ink-soft">{shrinking ? ts("photos.working") : t("photos.note")}</p>
            </div>
          ) : (
            <p className="text-ink-soft">{ts("photos.logFirst")}</p>
          )}
        </section>

        <section aria-labelledby="phone-attendance" className={card}>
          <h2 id="phone-attendance" className={heading}>
            {ts("attendance.title")}
            {waits("attendance") ? pending : null}
          </h2>
          {canWrite ? (
            <form
              key={JSON.stringify([current.attendance, current.known.length])}
              onSubmit={saveAttendance}
              className="flex flex-col gap-2"
            >
              {rows.map((row, i) => (
                <div
                  key={i}
                  className="flex flex-wrap items-center gap-2 border-t border-line pt-2 first:border-t-0"
                >
                  <input
                    name="name"
                    maxLength={120}
                    defaultValue={row.name}
                    autoComplete="off"
                    aria-label={ts("attendance.fields.name", { n: i + 1 })}
                    placeholder={ts("attendance.name")}
                    className={`${inputClass} min-w-36 flex-1`}
                  />
                  <input
                    name="trade"
                    maxLength={60}
                    defaultValue={row.trade ?? ""}
                    autoComplete="off"
                    aria-label={ts("attendance.fields.trade", { n: i + 1 })}
                    placeholder={ts("attendance.trade")}
                    className={`${inputClass} w-36`}
                  />
                  <select
                    name="status"
                    defaultValue={row.status}
                    aria-label={ts("attendance.fields.status", { n: i + 1 })}
                    className={`${inputClass} w-40`}
                  >
                    <option value="">{ts("attendance.notListed")}</option>
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {ts(`attendance.statuses.${s}`)}
                      </option>
                    ))}
                  </select>
                  <input type="hidden" name="dailyRate" value={row.dailyRate ?? ""} />
                  <input type="hidden" name="note" value={row.note ?? ""} />
                </div>
              ))}
              <div className="mt-2">
                <button type="submit" className={buttonClass("secondary")}>
                  {ts("attendance.save")}
                </button>
              </div>
            </form>
          ) : (
            <ul className="flex flex-col gap-1 text-ink">
              {current.attendance.map((w) => (
                <li key={w.name}>
                  {w.name}: {ts(`attendance.statuses.${w.status}`)}
                </li>
              ))}
            </ul>
          )}
        </section>

        {current.tasks.length > 0 ? (
          <section aria-labelledby="phone-tasks" className={card}>
            <h2 id="phone-tasks" className={heading}>
              {t("tasks.title")}
              {waits("task") ? pending : null}
            </h2>
            <ul className="flex flex-col gap-3">
              {current.tasks.map((task) => (
                <li
                  key={task.id}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3 first:border-t-0 first:pt-0"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-ink">{task.name}</p>
                    <p className="text-sm text-ink-soft">
                      {t("tasks.planned", { start: dayOf(task.startOn), end: dayOf(task.endOn) })}
                      {task.actualEnd
                        ? ` ${t("tasks.finished", { date: dayOf(task.actualEnd) })}`
                        : task.actualStart
                          ? ` ${t("tasks.started", { date: dayOf(task.actualStart) })}`
                          : ""}
                    </p>
                  </div>
                  {!view.canProgress || broken || task.actualEnd ? null : (
                    <button
                      type="button"
                      onClick={() => {
                        void add({
                          kind: "task",
                          projectId: current.id,
                          taskId: task.id,
                          actualStart: task.actualStart ?? view.today,
                          actualEnd: task.actualStart ? view.today : null,
                        });
                      }}
                      aria-label={t(task.actualStart ? "tasks.finishFor" : "tasks.startFor", {
                        name: task.name,
                      })}
                      className={buttonClass("secondary")}
                    >
                      {t(task.actualStart ? "tasks.finish" : "tasks.start")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section aria-labelledby="phone-snags" className={card}>
          <h2 id="phone-snags" className={heading}>
            {t("snags.title")}
            {waits("snag") ? pending : null}
          </h2>
          {current.snags.length === 0 ? (
            <p className="text-muted">{t("snags.none")}</p>
          ) : (
            <ul className="flex flex-col gap-1 text-ink">
              {current.snags.map((snag) => (
                <li key={snag.id}>
                  {snag.number === null ? t("snags.new") : ti("numbered.snag", { number: snag.number })}:{" "}
                  {snag.title}
                </li>
              ))}
            </ul>
          )}
          {canWrite ? (
            <form onSubmit={raiseSnag} className="flex flex-col gap-2">
              <div className="flex flex-col gap-1">
                <label htmlFor="phone-snag-title" className="text-sm font-semibold text-ink">
                  {ti("fields.title.snag")}
                </label>
                <input
                  id="phone-snag-title"
                  name="title"
                  maxLength={200}
                  autoComplete="off"
                  className={inputClass}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="phone-snag-location" className="text-sm font-semibold text-ink">
                  {ti("fields.location")}
                </label>
                <input
                  id="phone-snag-location"
                  name="location"
                  maxLength={120}
                  autoComplete="off"
                  className={inputClass}
                />
              </div>
              <div>
                <button type="submit" className={buttonClass("secondary")}>
                  {ti("raise.snag")}
                </button>
              </div>
            </form>
          ) : null}
        </section>

        {current.inspections.map((inspection) => (
          <section key={inspection.id} aria-labelledby={`phone-inspection-${inspection.id}`} className={card}>
            <h2 id={`phone-inspection-${inspection.id}`} className={heading}>
              {t("inspection", { title: inspection.title })}
              {waits("answers", (item) => item.kind === "answers" && item.inspectionId === inspection.id)
                ? pending
                : null}
            </h2>
            <form
              key={JSON.stringify(inspection.points.map((p) => [p.result, p.note]))}
              onSubmit={(event) => {
                saveAnswers(inspection.id, inspection.points, event);
              }}
              className="flex flex-col gap-3"
            >
              {inspection.points.map((point, i) => (
                <fieldset key={point.id} className="rounded-lg border border-line p-3" disabled={!canWrite}>
                  <legend className="px-1 font-semibold text-ink">
                    {String(i + 1)}. {point.point}
                  </legend>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                    {(["", ...RESULTS] as const).map((result) => (
                      <label key={result} className="flex min-h-11 items-center gap-2 text-ink">
                        <input
                          type="radio"
                          name={`result-${point.id}`}
                          value={result}
                          defaultChecked={(point.result ?? "") === result}
                          className="size-5"
                        />
                        {result === "" ? tn("results.open") : tn(`results.${result}`)}
                      </label>
                    ))}
                  </div>
                  <input
                    name={`note-${point.id}`}
                    maxLength={1000}
                    defaultValue={point.note ?? ""}
                    autoComplete="off"
                    aria-label={tn("points.noteFor", { n: i + 1 })}
                    placeholder={tn("points.note")}
                    className={`${inputClass} mt-2 w-full`}
                  />
                </fieldset>
              ))}
              {canWrite ? (
                <div>
                  <button type="submit" className={buttonClass("secondary")}>
                    {tn("points.save")}
                  </button>
                </div>
              ) : null}
            </form>
          </section>
        ))}
      </div>
    </>
  );
}
