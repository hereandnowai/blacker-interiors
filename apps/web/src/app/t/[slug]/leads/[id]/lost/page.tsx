import { buttonClass, Card, Field, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { moveLead } from "@/lib/lead-actions";
import { apiFetch } from "@/lib/api";
import { refLabel, type Lead, type Pipeline } from "@/lib/leads";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("leads"))("lostTitle") };
}

/** Asks why a lead was lost, then completes the move to the lost stage that brought the user here. */
export default async function LostReasonPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ stage?: string; back?: string; error?: string }>;
}) {
  const { slug, id } = await params;
  const q = await searchParams;
  const base = `/t/${slug}/leads`;
  const returnTo = `${base}/${id}`;
  const t = await getTranslations("leads");
  const lead = await apiFetch<Lead>(`/leads/${encodeURIComponent(id)}`, { tenant: slug, returnTo });
  const pipeline = await apiFetch<Pipeline>("/pipeline", { tenant: slug, returnTo });
  const stage = pipeline.stages.find((s) => s.id === q.stage && s.kind === "lost");
  if (!stage) notFound();
  const back = q.back === "board" ? "board" : "lead";
  return (
    <>
      <PageHeader title={t("lostTitle")} description={lead.name} />
      <Card className="max-w-xl">
        <form action={moveLead} className="flex flex-col gap-5">
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="id" value={lead.id} />
          <input type="hidden" name="stageId" value={stage.id} />
          <input type="hidden" name="back" value={back} />
          {q.error ? (
            <p role="alert" className="rounded-lg bg-bad-tint p-3 font-semibold text-bad">
              {t("errors.lostReasonRequired")}
            </p>
          ) : null}
          <Field label={t("lostPrompt")} htmlFor="lostReasonId">
            <select id="lostReasonId" name="lostReasonId" required className={inputClass}>
              {pipeline.lostReasons
                .filter((r) => r.active)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {refLabel(r, "lostReasons", t)}
                  </option>
                ))}
            </select>
          </Field>
          <div className="flex flex-wrap gap-3">
            <button type="submit" className={buttonClass("primary")}>
              {t("lostSave")}
            </button>
            <Link href={back === "board" ? `${base}/board` : returnTo} className={buttonClass("secondary")}>
              {t("cancel")}
            </Link>
          </div>
        </form>
      </Card>
    </>
  );
}
