import { buttonClass, Card, EmptyState, focusRing, PageHeader, Table, Td, Th } from "@designos/ui";
import { INTL_TAG, type Locale } from "@designos/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { answerAiNotice, saveAiPolicy } from "@/lib/ai-actions";
import { apiFetch, getMe } from "@/lib/api";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("aiSettings"))("title") };
}

interface Status {
  available: boolean;
  enabled: boolean;
  policy: "on" | "groq_only" | "off";
  workerSet: boolean;
  consent: "granted" | "declined" | "none";
  canUse: boolean;
  canManage: boolean;
}

interface Job {
  id: string;
  task: string;
  status: string;
  outcome: string | null;
  reason: string | null;
  createdAt: string;
}

interface Usage {
  days: number;
  jobs: { task: string; status: string; outcome: string | null; reason: string | null; jobs: number }[];
  calls: {
    task: string;
    provider: string;
    model: string;
    outcome: string;
    calls: number;
    inputTokens: number;
    outputTokens: number;
    latencyMs: number;
  }[];
  recent: Job[];
}

const POLICIES = ["on", "groq_only", "off"] as const;

/**
 * AI in a workspace (Phase 3 S11; PRD 7.5, 7.6): whether it is on and why not, what the workspace allows, the
 * notice each person answers before their first use, and what was used. Everything here is about whether a
 * question may be asked; a feature that asks one always has its way by hand.
 */
export default async function AiSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const { slug } = await params;
  const { saved } = await searchParams;
  const returnTo = `/t/${slug}/settings/ai`;
  const t = await getTranslations("aiSettings");
  const tp = await getTranslations("pipeline");
  const locale = (await getLocale()) as Locale;
  await getMe(slug, returnTo);
  const status = await apiFetch<Status>("/ai/status", { tenant: slug, returnTo });
  if (!status.canUse && !status.canManage) forbidden();
  const usage = status.canManage ? await apiFetch<Usage>("/ai/usage", { tenant: slug, returnTo }) : null;
  // Times in the list are the workspace's own; only those who see the list need its time zone.
  const workspace = usage
    ? await apiFetch<{ timezone: string }>("/tenant", { tenant: slug, returnTo })
    : null;

  const state = !status.workerSet
    ? "notSetUp"
    : !status.enabled
      ? "notEnabled"
      : status.policy === "off"
        ? "policyOff"
        : status.policy === "groq_only"
          ? "groqOnly"
          : "on";
  const number = new Intl.NumberFormat(INTL_TAG[locale]);
  const seconds = new Intl.NumberFormat(INTL_TAG[locale], { maximumFractionDigits: 1 });
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: workspace?.timezone ?? "UTC",
  });
  const task = (name: string): string => {
    const key = `tasks.${name.replace(".", "_")}`;
    return t.has(key) ? t(key) : name;
  };
  /** How a question ended, in words: answered (and how), still open, or by hand (and why). */
  const ended = (row: { status: string; outcome: string | null; reason: string | null }): string => {
    const code = row.status === "done" ? row.outcome : row.status === "final" ? row.reason : row.status;
    const key = `ended.${code ?? "other"}`;
    return t.has(key) ? t(key) : t("ended.other");
  };
  const callEnded = (code: string): string => (t.has(`callEnded.${code}`) ? t(`callEnded.${code}`) : code);

  return (
    <>
      <Link
        href={`/t/${slug}/settings`}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {tp("back")}
      </Link>
      <PageHeader title={t("title")} description={t("subtitle")} />
      {saved ? (
        <p role="status" className="mb-6 max-w-3xl rounded-lg bg-good-tint p-3 font-semibold text-good">
          {t("saved")}
        </p>
      ) : null}
      <div className="flex max-w-3xl flex-col gap-6">
        <Card aria-labelledby="ai-state" className="flex flex-col gap-3">
          <h2 id="ai-state" className="text-lg font-bold text-ink">
            {t("state.heading")}
          </h2>
          <p className="font-semibold text-ink" data-ai-state={state}>
            {t(`state.${state}`)}
          </p>
          <p className="text-ink-soft">{t("state.never")}</p>
          <p className="text-ink-soft">{t("state.byHand")}</p>
        </Card>

        {status.canManage ? (
          <Card aria-labelledby="ai-policy" className="flex flex-col gap-4">
            <h2 id="ai-policy" className="text-lg font-bold text-ink">
              {t("policy.heading")}
            </h2>
            <ActionForm
              key={status.policy}
              action={saveAiPolicy}
              messages={{ generic: t("policy.errors.generic") }}
              className="flex flex-col gap-4"
            >
              <input type="hidden" name="slug" value={slug} />
              <fieldset className="flex flex-col gap-3">
                <legend className="mb-2 font-semibold text-ink">{t("policy.legend")}</legend>
                {POLICIES.map((policy) => (
                  <label key={policy} className="flex min-h-11 items-start gap-3">
                    <input
                      type="radio"
                      name="policy"
                      value={policy}
                      defaultChecked={status.policy === policy}
                      aria-describedby={`ai-policy-${policy}-hint`}
                      className="mt-1 size-5"
                    />
                    <span>
                      <span className="font-semibold text-ink">{t(`policy.${policy}`)}</span>
                      <span id={`ai-policy-${policy}-hint`} className="block text-sm text-muted">
                        {t(`policy.${policy}Hint`)}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <div>
                <button type="submit" className={buttonClass("primary")}>
                  {t("policy.save")}
                </button>
              </div>
            </ActionForm>
          </Card>
        ) : null}

        {status.canUse ? (
          <Card aria-labelledby="ai-notice" className="flex flex-col gap-3">
            <h2 id="ai-notice" className="text-lg font-bold text-ink">
              {t("notice.heading")}
            </h2>
            <p className="text-ink-soft">{t("notice.intro")}</p>
            <ul className="flex list-disc flex-col gap-2 ps-6 text-ink-soft">
              <li>{t("notice.groq")}</li>
              <li>{t("notice.google")}</li>
            </ul>
            <p className="font-semibold text-ink">{t("notice.care")}</p>
            <p className="text-ink-soft">{t("notice.choice")}</p>
            <p role="status" className="font-semibold text-ink" data-ai-consent={status.consent}>
              {t(`notice.${status.consent}`)}
            </p>
            <form action={answerAiNotice} className="flex flex-wrap gap-3">
              <input type="hidden" name="slug" value={slug} />
              {status.consent !== "granted" ? (
                <button type="submit" name="decision" value="granted" className={buttonClass("primary")}>
                  {t("notice.accept")}
                </button>
              ) : null}
              {status.consent !== "declined" ? (
                <button type="submit" name="decision" value="declined" className={buttonClass("secondary")}>
                  {t("notice.decline")}
                </button>
              ) : null}
            </form>
          </Card>
        ) : null}
      </div>

      {usage ? (
        <section aria-labelledby="ai-usage" className="mt-8 flex flex-col gap-6">
          <h2 id="ai-usage" className="text-lg font-bold text-ink">
            {t("usage.heading", { days: usage.days })}
          </h2>
          {usage.jobs.length === 0 ? (
            <EmptyState>{t("usage.none")}</EmptyState>
          ) : (
            <>
              <Table caption={t("usage.jobs")}>
                <thead>
                  <tr>
                    <Th>{t("usage.task")}</Th>
                    <Th>{t("usage.ended")}</Th>
                    <Th>{t("usage.count")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {usage.jobs.map((row) => (
                    <tr key={`${row.task}-${row.status}-${row.outcome ?? ""}-${row.reason ?? ""}`}>
                      <Td>{task(row.task)}</Td>
                      <Td>{ended(row)}</Td>
                      <Td>{number.format(row.jobs)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              {usage.calls.length > 0 ? (
                <Table caption={t("usage.calls")}>
                  <thead>
                    <tr>
                      <Th>{t("usage.task")}</Th>
                      <Th>{t("usage.provider")}</Th>
                      <Th>{t("usage.model")}</Th>
                      <Th>{t("usage.ended")}</Th>
                      <Th>{t("usage.count")}</Th>
                      <Th>{t("usage.tokensIn")}</Th>
                      <Th>{t("usage.tokensOut")}</Th>
                      <Th>{t("usage.seconds")}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {usage.calls.map((row) => (
                      <tr key={`${row.task}-${row.provider}-${row.model}-${row.outcome}`}>
                        <Td>{task(row.task)}</Td>
                        <Td>
                          <span dir="ltr">{row.provider}</span>
                        </Td>
                        <Td>
                          <code dir="ltr">{row.model}</code>
                        </Td>
                        <Td>{callEnded(row.outcome)}</Td>
                        <Td>{number.format(row.calls)}</Td>
                        <Td>{number.format(row.inputTokens)}</Td>
                        <Td>{number.format(row.outputTokens)}</Td>
                        <Td>{seconds.format(row.calls > 0 ? row.latencyMs / row.calls / 1000 : 0)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              ) : null}
              <Table caption={t("usage.recent")}>
                <thead>
                  <tr>
                    <Th>{t("usage.when")}</Th>
                    <Th>{t("usage.task")}</Th>
                    <Th>{t("usage.ended")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {usage.recent.map((row) => (
                    <tr key={row.id}>
                      <Td>
                        <time dateTime={row.createdAt}>{when.format(new Date(row.createdAt))}</time>
                      </Td>
                      <Td>{task(row.task)}</Td>
                      <Td>{ended(row)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </>
          )}
        </section>
      ) : null}
    </>
  );
}
