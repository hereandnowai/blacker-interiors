import { Badge, buttonClass, Card, focusRing, inputClass, PageHeader, Table, Td, Th } from "@designos/ui";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { apiFetch, getMe } from "@/lib/api";
import { refLabel, type Pipeline } from "@/lib/leads";
import { addLostReason, addStage, removeStage, updateLostReason, updateStage } from "@/lib/pipeline-actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("pipeline"))("title") };
}

const KIND_TONE = { open: "neutral", won: "good", lost: "bad" } as const;
const ERRORS = ["inUse", "lastOfKind", "nameRequired", "generic"] as const;

export default async function PipelineSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { slug } = await params;
  const { error } = await searchParams;
  const returnTo = `/t/${slug}/settings/pipeline`;
  const t = await getTranslations("pipeline");
  const tl = await getTranslations("leads");
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("pipeline.manage")) forbidden();
  const pipeline = await apiFetch<Pipeline>("/pipeline", { tenant: slug, returnTo });
  const errorKey = ERRORS.find((e) => e === error);
  const iconButton = `inline-flex size-11 items-center justify-center rounded-lg border border-line-strong bg-surface text-ink hover:bg-tint ${focusRing}`;

  return (
    <>
      <Link
        href={`/t/${slug}/settings`}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader title={t("title")} description={t("subtitle")} />
      {errorKey ? (
        <p role="alert" className="mb-6 max-w-3xl rounded-lg bg-bad-tint p-3 font-semibold text-bad">
          {t(`errors.${errorKey}`)}
        </p>
      ) : null}

      <div className="flex max-w-4xl flex-col gap-6">
        <Card aria-labelledby="stages-title" className="flex flex-col gap-4">
          <h2 id="stages-title" className="text-lg font-bold text-ink">
            {t("stages")}
          </h2>
          <Table caption={t("stages")}>
            <thead>
              <tr>
                <Th>{t("name")}</Th>
                <Th>{t("kind")}</Th>
                <Th>{t("leads")}</Th>
                <Th>{t("actions")}</Th>
              </tr>
            </thead>
            <tbody>
              {pipeline.stages.map((stage, index) => {
                const name = refLabel(stage, "stages", tl);
                return (
                  <tr key={stage.id}>
                    <Td>
                      <span className="font-semibold">{name}</span>
                    </Td>
                    <Td>
                      <Badge tone={KIND_TONE[stage.kind]}>{t(`kinds.${stage.kind}`)}</Badge>
                    </Td>
                    <Td>{stage.leads}</Td>
                    <Td>
                      <div className="flex flex-wrap items-center gap-2">
                        <form action={updateStage}>
                          <input type="hidden" name="slug" value={slug} />
                          <input type="hidden" name="id" value={stage.id} />
                          <button
                            type="submit"
                            name="op"
                            value="up"
                            disabled={index === 0}
                            aria-label={t("moveUp", { name })}
                            className={`${iconButton} disabled:opacity-40`}
                          >
                            <ArrowUp aria-hidden="true" className="size-5" />
                          </button>
                        </form>
                        <form action={updateStage}>
                          <input type="hidden" name="slug" value={slug} />
                          <input type="hidden" name="id" value={stage.id} />
                          <button
                            type="submit"
                            name="op"
                            value="down"
                            disabled={index === pipeline.stages.length - 1}
                            aria-label={t("moveDown", { name })}
                            className={`${iconButton} disabled:opacity-40`}
                          >
                            <ArrowDown aria-hidden="true" className="size-5" />
                          </button>
                        </form>
                        <details>
                          <summary
                            className={`cursor-pointer rounded px-1 font-semibold text-accent ${focusRing}`}
                          >
                            {t("rename")}
                          </summary>
                          <form action={updateStage} className="mt-2 flex flex-wrap items-end gap-2">
                            <input type="hidden" name="slug" value={slug} />
                            <input type="hidden" name="id" value={stage.id} />
                            <div className="flex flex-col gap-1">
                              <label
                                htmlFor={`stage-name-${stage.id}`}
                                className="text-sm font-semibold text-ink"
                              >
                                {t("renameLabel", { name })}
                              </label>
                              <input
                                id={`stage-name-${stage.id}`}
                                name="name"
                                defaultValue={stage.name ?? ""}
                                maxLength={60}
                                className={inputClass}
                              />
                            </div>
                            <button
                              type="submit"
                              name="op"
                              value="rename"
                              className={buttonClass("secondary")}
                            >
                              {t("save")}
                            </button>
                            {stage.key && stage.name ? (
                              <button type="submit" name="op" value="reset" className={buttonClass("ghost")}>
                                {t("reset")}
                              </button>
                            ) : null}
                          </form>
                        </details>
                        <form action={removeStage}>
                          <input type="hidden" name="slug" value={slug} />
                          <input type="hidden" name="id" value={stage.id} />
                          <button
                            type="submit"
                            aria-label={t("removeLabel", { name })}
                            className={buttonClass("ghost", "text-bad")}
                          >
                            {t("remove")}
                          </button>
                        </form>
                      </div>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <form action={addStage} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="slug" value={slug} />
            <div className="flex flex-col gap-1">
              <label htmlFor="new-stage" className="text-sm font-semibold text-ink">
                {t("newStageName")}
              </label>
              <input id="new-stage" name="name" required maxLength={60} className={inputClass} />
            </div>
            <button type="submit" className={buttonClass("primary")}>
              {t("addStage")}
            </button>
          </form>
        </Card>

        <Card aria-labelledby="reasons-title" className="flex flex-col gap-4">
          <h2 id="reasons-title" className="text-lg font-bold text-ink">
            {t("lostReasons")}
          </h2>
          <ul className="flex flex-col">
            {pipeline.lostReasons.map((reason) => {
              const name = refLabel(reason, "lostReasons", tl);
              return (
                <li
                  key={reason.id}
                  className="flex flex-wrap items-center justify-between gap-3 border-t border-line py-3 first:border-t-0 first:pt-0"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-ink">{name}</span>
                    <Badge tone={reason.active ? "neutral" : "warn"}>
                      {reason.active ? t("offered") : t("retired")}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <details>
                      <summary
                        className={`cursor-pointer rounded px-1 font-semibold text-accent ${focusRing}`}
                      >
                        {t("rename")}
                      </summary>
                      <form action={updateLostReason} className="mt-2 flex flex-wrap items-end gap-2">
                        <input type="hidden" name="slug" value={slug} />
                        <input type="hidden" name="id" value={reason.id} />
                        <div className="flex flex-col gap-1">
                          <label
                            htmlFor={`reason-name-${reason.id}`}
                            className="text-sm font-semibold text-ink"
                          >
                            {t("renameLabel", { name })}
                          </label>
                          <input
                            id={`reason-name-${reason.id}`}
                            name="name"
                            defaultValue={reason.name ?? ""}
                            maxLength={80}
                            className={inputClass}
                          />
                        </div>
                        <button type="submit" name="op" value="rename" className={buttonClass("secondary")}>
                          {t("save")}
                        </button>
                        {reason.key && reason.name ? (
                          <button type="submit" name="op" value="reset" className={buttonClass("ghost")}>
                            {t("reset")}
                          </button>
                        ) : null}
                      </form>
                    </details>
                    <form action={updateLostReason}>
                      <input type="hidden" name="slug" value={slug} />
                      <input type="hidden" name="id" value={reason.id} />
                      <button
                        type="submit"
                        name="op"
                        value={reason.active ? "retire" : "restore"}
                        className={buttonClass("secondary")}
                      >
                        {reason.active ? t("retire") : t("restore")}
                      </button>
                    </form>
                  </div>
                </li>
              );
            })}
          </ul>
          <form action={addLostReason} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="slug" value={slug} />
            <div className="flex flex-col gap-1">
              <label htmlFor="new-reason" className="text-sm font-semibold text-ink">
                {t("newReasonName")}
              </label>
              <input id="new-reason" name="name" required maxLength={80} className={inputClass} />
            </div>
            <button type="submit" className={buttonClass("primary")}>
              {t("addReason")}
            </button>
          </form>
        </Card>
      </div>
    </>
  );
}
