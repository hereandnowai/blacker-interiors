import { INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, Card, EmptyState, Table, Td, Th } from "@designos/ui";
import { getLocale, getTranslations } from "next-intl/server";
import { apiFetch } from "@/lib/api";

interface Backups {
  latestRestoreTest: string | null;
  items: { kind: string; startedAt: string; finishedAt: string | null; result: string }[];
}

export default async function AdminBackups() {
  const t = await getTranslations();
  const locale = (await getLocale()) as Locale;
  const data = await apiFetch<Backups>("/platform/backup-runs", { returnTo: "/admin/backups" });
  const fmt = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeStyle: "short" });
  return (
    <>
      <Card className="mb-6">
        <p className="text-sm font-medium text-slate-600">{t("admin.latestRestoreTest")}</p>
        <p className="mt-1 text-lg font-semibold">
          {data.latestRestoreTest ? fmt.format(new Date(data.latestRestoreTest)) : t("admin.never")}
        </p>
      </Card>
      {data.items.length === 0 ? (
        <EmptyState>{t("admin.noBackups")}</EmptyState>
      ) : (
        <Table caption={t("admin.backups")}>
          <thead>
            <tr>
              <Th>{t("admin.kind")}</Th>
              <Th>{t("admin.started")}</Th>
              <Th>{t("admin.finished")}</Th>
              <Th>{t("admin.result")}</Th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((r) => (
              <tr key={`${r.kind}:${r.startedAt}`}>
                <Td>
                  <code dir="ltr">{r.kind}</code>
                </Td>
                <Td>{fmt.format(new Date(r.startedAt))}</Td>
                <Td>{r.finishedAt ? fmt.format(new Date(r.finishedAt)) : "-"}</Td>
                <Td>
                  <Badge tone={r.result === "ok" ? "good" : r.result === "failed" ? "bad" : "warn"}>
                    {t.has(`status.${r.result}`) ? t(`status.${r.result}`) : r.result}
                  </Badge>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </>
  );
}
