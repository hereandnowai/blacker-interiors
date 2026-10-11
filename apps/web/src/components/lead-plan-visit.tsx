import { INTL_TAG, LOCALES, type Locale } from "@designos/i18n";
import { formatMoney } from "@designos/i18n/money";
import { buttonClass, Card, DescriptionList, focusRing, Table, Td, Th } from "@designos/ui";
import { getLocale, getTranslations } from "next-intl/server";
import { rawApi } from "@/lib/api";

interface Range {
  from: number;
  to: number;
}
/** What a visitor sent on the plan page, as the API gives it (`GET /leads/:id/plan-visit`). */
interface PlanVisit {
  id: string;
  finishedAt: string;
  locale: string;
  style: string | null;
  budgetTier: string | null;
  roomsFrom: "ai" | "typed" | null;
  rooms: { name: string; type: string; width: string; length: string; range: Range | null }[];
  currency: string;
  total: Range | null;
  proposal: "pending" | "ready" | "failed" | null;
  picture: boolean;
  notRead: string | null;
}

/**
 * On a lead that came from the public plan page (Phase 3 S14): what the visitor gave, for whoever calls them
 * back. The rooms as they settled them, the look and budget they chose, the range they were shown, their
 * proposal and their plan. Every amount is the one kept when the visit ended, shown as it is: nothing is added
 * up or priced here. Draws nothing when the lead did not come from there, or when the answer does not come.
 */
export async function LeadPlanVisit({ slug, leadId }: { slug: string; leadId: string }) {
  const answer = await rawApi<{ visit: PlanVisit | null }>(`/leads/${leadId}/plan-visit`, slug);
  const visit = answer?.status === 200 ? (answer.body as { visit: PlanVisit | null }).visit : null;
  if (!visit) return null;
  const t = await getTranslations("leadPlanVisit");
  const td = await getTranslations("designs");
  const tp = await getTranslations("plans");
  const tl = await getTranslations("languages");
  const locale = (await getLocale()) as Locale;
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium" });
  const money = (minor: number): string => formatMoney(minor, visit.currency, locale);
  const base = `/t/${slug}/leads/${leadId}/plan-visit`;
  const theirs = LOCALES.find((l) => l === visit.locale);
  return (
    <Card aria-labelledby="lead-plan-visit" className="flex flex-col gap-4">
      <div>
        <h2 id="lead-plan-visit" className="text-lg font-bold text-ink">
          {t("title")}
        </h2>
        <p className="mt-1 text-ink-soft">{t("intro", { date: when.format(new Date(visit.finishedAt)) })}</p>
      </div>
      <DescriptionList
        items={[
          {
            label: t("look"),
            value: visit.style && td.has(`styles.${visit.style}`) ? td(`styles.${visit.style}`) : visit.style,
          },
          {
            label: t("budget"),
            value:
              visit.budgetTier && td.has(`tiers.${visit.budgetTier}`)
                ? td(`tiers.${visit.budgetTier}`)
                : visit.budgetTier,
          },
          { label: t("rooms"), value: visit.roomsFrom ? t(`from.${visit.roomsFrom}`) : null },
          { label: t("language"), value: theirs ? tl(theirs) : visit.locale },
        ]}
      />
      {visit.notRead ? (
        <p role="note" className="rounded-lg border border-warn bg-warn-tint p-3 text-ink">
          {t(visit.notRead === "needs_a_person" ? "notRead.needs_a_person" : "notRead.other")}
        </p>
      ) : null}
      <Table caption={t("table.caption")}>
        <thead>
          <tr>
            <Th scope="col">{t("table.room")}</Th>
            <Th scope="col">{t("table.kind")}</Th>
            <Th scope="col">{t("table.size")}</Th>
            <Th scope="col" className="text-end">
              {t("table.range")}
            </Th>
          </tr>
        </thead>
        <tbody>
          {visit.rooms.map((room, i) => (
            <tr key={i}>
              <Th scope="row">
                <bdi>{room.name}</bdi>
              </Th>
              <Td>{tp.has(`roomTypes.${room.type}`) ? tp(`roomTypes.${room.type}`) : room.type}</Td>
              <Td>
                <bdi dir="ltr">
                  {room.width} x {room.length}
                </bdi>
              </Td>
              <Td className="text-end tabular-nums">
                {room.range
                  ? t("rangeOf", { from: money(room.range.from), to: money(room.range.to) })
                  : t("table.afterVisit")}
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
      <div>
        <p data-plan-visit-total className="font-semibold text-ink">
          {visit.total
            ? t("total", { from: money(visit.total.from), to: money(visit.total.to) })
            : t("noTotal")}
        </p>
        <p className="mt-1 text-sm text-ink-soft">{t("notAQuote")}</p>
      </div>
      {visit.proposal === "ready" ? (
        <p>
          <a href={`${base}/proposal`} className={buttonClass("secondary")}>
            {t("proposal.ready")}
          </a>
        </p>
      ) : visit.proposal ? (
        <p className="text-ink-soft">{t(`proposal.${visit.proposal}`)}</p>
      ) : null}
      {visit.picture ? (
        <div className="flex flex-col gap-2">
          <h3 className="font-bold text-ink">{t("plan.heading")}</h3>
          <img
            src={`${base}/picture`}
            alt={t("plan.alt")}
            className="max-h-96 w-auto max-w-full self-start rounded-lg border border-line"
          />
          <p>
            <a
              href={`${base}/picture`}
              target="_blank"
              rel="noreferrer"
              className={`font-semibold text-ink underline underline-offset-4 ${focusRing}`}
            >
              {t("plan.open")}
            </a>
          </p>
        </div>
      ) : null}
    </Card>
  );
}
