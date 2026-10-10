import { Badge, buttonClass, focusRing } from "@designos/ui";
import {
  ArrowRightLeft,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  StickyNote,
  Users,
  type LucideIcon,
} from "lucide-react";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { MapDisclosure } from "@/components/map-disclosure";
import type { MapSettings } from "@/components/map-view";
import { completeActivity, deleteActivity } from "@/lib/activity-actions";
import { isOverdue, type Activity, type ActivityKind } from "@/lib/activities";
import { memberLabel, refLabel, type StageEvent } from "@/lib/leads";

const ICONS: Record<ActivityKind, LucideIcon> = {
  call: Phone,
  note: StickyNote,
  meeting: Users,
  site_visit: MapPin,
  whatsapp: MessageCircle,
  email: Mail,
};

function Mark({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-9 shrink-0 items-center justify-center rounded-full bg-tint text-accent"
    >
      <Icon className="size-4" />
    </span>
  );
}

/**
 * Everything on a lead in time order: follow-ups still to do first (soonest first), then what happened together with
 * the stage changes (newest first). `format` shows a time on the workspace's clock.
 */
export async function LeadTimeline({
  slug,
  target,
  activities,
  stageEvents,
  format,
  map,
  canWrite,
  canRemove,
}: {
  slug: string;
  /** The lead or the project whose page this is; forms return there. */
  target: { leadId: string } | { projectId: string };
  activities: Activity[];
  stageEvents: StageEvent[];
  format: (iso: string) => string;
  /** Null when maps are off: a marked place then shows as its coordinates only. */
  map: MapSettings | null;
  canWrite: boolean;
  /** Whether the viewer may remove this entry (its author, or someone who may delete leads). */
  canRemove: (activity: Activity) => boolean;
}) {
  const t = await getTranslations("activities");
  const tl = await getTranslations("leads");
  const todo = activities.filter((a) => a.doneAt === null);
  const done = activities.filter((a) => a.doneAt !== null);

  const hidden = (id: string) => (
    <>
      <input type="hidden" name="slug" value={slug} />
      {"leadId" in target ? (
        <input type="hidden" name="leadId" value={target.leadId} />
      ) : (
        <input type="hidden" name="projectId" value={target.projectId} />
      )}
      <input type="hidden" name="id" value={id} />
    </>
  );
  const mapLabels = { map: t("map.label"), zoomIn: t("map.zoomIn"), zoomOut: t("map.zoomOut") };
  const body = (a: Activity) => {
    const spot =
      a.location?.latitude != null && a.location.longitude != null
        ? { latitude: a.location.latitude, longitude: a.location.longitude }
        : null;
    return (
      <>
        {a.summary ? <p className="whitespace-pre-line text-ink">{a.summary}</p> : null}
        {a.location?.text ? (
          <p className="text-sm text-ink-soft">
            {t("place")}: {a.location.text}
          </p>
        ) : null}
        {spot ? (
          <p className="text-sm text-ink-soft">
            {t.rich("map.coordinates", {
              value: () => (
                <span dir="ltr">
                  {spot.latitude.toFixed(5)}, {spot.longitude.toFixed(5)}
                </span>
              ),
            })}
          </p>
        ) : null}
        {spot && map ? (
          <MapDisclosure
            settings={map}
            point={spot}
            summary={t("map.showOnMap")}
            unavailable={t("map.unavailable")}
            labels={mapLabels}
          />
        ) : null}
      </>
    );
  };
  const remove = (a: Activity, what: string) =>
    canWrite && canRemove(a) ? (
      <details className="text-sm">
        <summary
          aria-label={t("removeLabel", { what })}
          className={`inline-flex min-h-11 cursor-pointer items-center rounded px-1 font-semibold text-ink-soft ${focusRing}`}
        >
          {t("remove")}
        </summary>
        <form action={deleteActivity} className="mt-1">
          {hidden(a.id)}
          <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
            {t("removeConfirm")}
          </button>
        </form>
      </details>
    ) : null;

  const entries: { at: string; key: string; node: ReactNode }[] = [
    ...done.map((a) => {
      const what = `${t(`kinds.${a.kind}`)}, ${format(a.doneAt ?? a.createdAt)}`;
      return {
        at: a.doneAt ?? a.createdAt,
        key: a.id,
        node: (
          <div className="flex gap-3">
            <Mark icon={ICONS[a.kind]} />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className="font-semibold text-ink">{t(`kinds.${a.kind}`)}</p>
              {body(a)}
              <p className="text-sm text-muted">
                {a.by ? `${memberLabel(a.by)} · ` : ""}
                <time dateTime={a.doneAt ?? a.createdAt}>{format(a.doneAt ?? a.createdAt)}</time>
                {a.dueAt ? ` · ${t("wasDue", { when: format(a.dueAt) })}` : ""}
              </p>
              {remove(a, what)}
            </div>
          </div>
        ),
      };
    }),
    ...stageEvents.map((event) => ({
      at: event.at,
      key: event.id,
      node: (
        <div className="flex gap-3">
          <Mark icon={ArrowRightLeft} />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p className="font-semibold text-ink">
              {event.from
                ? tl("historyMoved", {
                    from: refLabel(event.from, "stages", tl),
                    to: refLabel(event.to, "stages", tl),
                  })
                : tl("historyStarted", { to: refLabel(event.to, "stages", tl) })}
              {event.lostReason ? ` (${refLabel(event.lostReason, "lostReasons", tl)})` : ""}
            </p>
            <p className="text-sm text-muted">
              {event.by ? `${memberLabel(event.by)} · ` : ""}
              <time dateTime={event.at}>{format(event.at)}</time>
            </p>
          </div>
        </div>
      ),
    })),
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  return (
    <>
      <section aria-labelledby="lead-todo">
        <h3 id="lead-todo" className="mb-2 font-bold text-ink">
          {t("followUps")}
        </h3>
        {todo.length === 0 ? (
          <p className="text-muted">{t("followUpsEmpty")}</p>
        ) : (
          <ul className="flex flex-col">
            {todo.map((a) => {
              const when = format(a.dueAt ?? a.createdAt);
              const what = `${t(`kinds.${a.kind}`)}, ${when}`;
              return (
                <li key={a.id} className="flex gap-3 border-t border-line py-3 first:border-t-0 first:pt-0">
                  <Mark icon={ICONS[a.kind]} />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <p className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                      {t(`kinds.${a.kind}`)}
                      {isOverdue(a) ? <Badge tone="bad">{t("overdue")}</Badge> : null}
                    </p>
                    {body(a)}
                    <p className="text-sm text-muted">
                      {t("due", { when })}
                      {a.assignee ? ` · ${t("for", { name: memberLabel(a.assignee) })}` : ""}
                    </p>
                    {canWrite ? (
                      <div className="flex flex-wrap items-center gap-3">
                        <form action={completeActivity}>
                          {hidden(a.id)}
                          <button
                            type="submit"
                            aria-label={t("markDoneLabel", { what })}
                            className={buttonClass("secondary")}
                          >
                            {t("markDone")}
                          </button>
                        </form>
                        {remove(a, what)}
                      </div>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section aria-labelledby="lead-history" className="mt-6">
        <h3 id="lead-history" className="mb-2 font-bold text-ink">
          {t("timeline")}
        </h3>
        {entries.length === 0 ? (
          <p className="text-muted">{t("timelineEmpty")}</p>
        ) : (
          <ol className="flex flex-col">
            {entries.map((entry) => (
              <li key={entry.key} className="border-t border-line py-3 first:border-t-0 first:pt-0">
                {entry.node}
              </li>
            ))}
          </ol>
        )}
      </section>
    </>
  );
}
