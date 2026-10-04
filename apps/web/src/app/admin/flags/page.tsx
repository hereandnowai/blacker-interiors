import { Badge, EmptyState, Table, Td, Th } from "@designos/ui";
import { getTranslations } from "next-intl/server";
import { apiFetch } from "@/lib/api";

export default async function AdminFlags() {
  const t = await getTranslations("admin");
  const { items } = await apiFetch<{
    items: { key: string; tenantSlug: string | null; enabled: boolean; description: string | null }[];
  }>("/platform/feature-flags", { returnTo: "/admin/flags" });
  if (items.length === 0) return <EmptyState>{t("noFlags")}</EmptyState>;
  return (
    <Table caption={t("flags")}>
      <thead>
        <tr>
          <Th>{t("flagKey")}</Th>
          <Th>{t("flagScope")}</Th>
          <Th>{t("enabled")}</Th>
        </tr>
      </thead>
      <tbody>
        {items.map((f) => (
          <tr key={`${f.key}:${f.tenantSlug ?? ""}`}>
            <Td>
              <code dir="ltr">{f.key}</code>
              {f.description ? <p className="text-sm text-slate-600">{f.description}</p> : null}
            </Td>
            <Td>{f.tenantSlug ?? t("global")}</Td>
            <Td>
              <Badge tone={f.enabled ? "good" : "neutral"}>{f.enabled ? "on" : "off"}</Badge>
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
