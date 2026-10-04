import { Badge, Table, Td, Th } from "@designos/ui";
import { INTL_TAG, type Locale } from "@designos/i18n";
import { getLocale, getTranslations } from "next-intl/server";
import { apiFetch } from "@/lib/api";

interface Tenants {
  items: {
    slug: string;
    name: string;
    status: string;
    region: string;
    baseCurrency: string;
    aiEnabled: boolean;
    createdAt: string;
  }[];
}

export default async function AdminTenants() {
  const t = await getTranslations();
  const locale = (await getLocale()) as Locale;
  const { items } = await apiFetch<Tenants>("/platform/tenants", { returnTo: "/admin" });
  const fmt = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium" });
  return (
    <Table caption={t("admin.tenants")}>
      <thead>
        <tr>
          <Th>{t("settings.name")}</Th>
          <Th>{t("admin.slug")}</Th>
          <Th>{t("admin.status")}</Th>
          <Th>{t("admin.region")}</Th>
          <Th>{t("admin.currency")}</Th>
          <Th>{t("admin.aiEnabled")}</Th>
          <Th>{t("admin.created")}</Th>
        </tr>
      </thead>
      <tbody>
        {items.map((x) => (
          <tr key={x.slug}>
            <Td>{x.name}</Td>
            <Td>
              <code dir="ltr">{x.slug}</code>
            </Td>
            <Td>
              <Badge tone={x.status === "active" ? "good" : "warn"}>
                {t.has(`status.${x.status}`) ? t(`status.${x.status}`) : x.status}
              </Badge>
            </Td>
            <Td>{x.region}</Td>
            <Td>{x.baseCurrency}</Td>
            <Td>{x.aiEnabled ? t("common.yes") : t("common.no")}</Td>
            <Td>
              <time dateTime={x.createdAt}>{fmt.format(new Date(x.createdAt))}</time>
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
