import { Badge, buttonClass, Field, focusRing, inputClass, PageHeader, Table, Td, Th } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { apiFetch, getMe } from "@/lib/api";
import type { Vendor } from "@/lib/vendors";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("vendors"))("title") };
}

/**
 * Vendors (PRD M11): who the firm buys from. Whoever sees what things cost reads the list; whoever does the
 * buying (`vendors.manage`) adds and changes vendors.
 */
export default async function VendorsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ q?: string; show?: string }>;
}) {
  const { slug } = await params;
  const asked = await searchParams;
  const base = `/t/${slug}/buying/vendors`;
  const t = await getTranslations("vendors");
  const me = await getMe(slug, base);
  if (!me.permissions.includes("vendors.read")) forbidden();
  const canManage = me.permissions.includes("vendors.manage");
  const text = asked.q?.trim() ?? "";
  const show = asked.show === "active" ? "active" : "all";
  const query = new URLSearchParams({ show });
  if (text) query.set("q", text);
  const { items } = await apiFetch<{ items: Vendor[] }>(`/vendors?${query.toString()}`, {
    tenant: slug,
    returnTo: base,
  });
  const filtered = text !== "" || show === "active";

  return (
    <>
      <Link
        href={`/t/${slug}/buying`}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("backToBuying")}
      </Link>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          canManage ? (
            <Link href={`${base}/new`} className={buttonClass("primary")}>
              {t("addOne")}
            </Link>
          ) : undefined
        }
      />
      <form
        // Starts afresh with the filters of the address: "Reset" also clears what was typed and not applied.
        key={`${text}|${show}`}
        role="search"
        method="get"
        className="mb-5 flex flex-wrap items-end gap-3"
      >
        <Field label={t("search")} htmlFor="vendors-q">
          <input
            id="vendors-q"
            name="q"
            type="search"
            maxLength={100}
            defaultValue={text}
            className={inputClass}
          />
        </Field>
        <Field label={t("show")} htmlFor="vendors-show">
          <select id="vendors-show" name="show" defaultValue={show} className={inputClass}>
            <option value="all">{t("showAll")}</option>
            <option value="active">{t("showActive")}</option>
          </select>
        </Field>
        <button type="submit" className={buttonClass("secondary")}>
          {t("apply")}
        </button>
        {filtered ? (
          <Link href={base} className={buttonClass("ghost")}>
            {t("reset")}
          </Link>
        ) : null}
      </form>
      {items.length === 0 ? (
        <p className="text-muted">{t(filtered ? "noMatch" : "empty")}</p>
      ) : (
        <Table caption={t("title")}>
          <thead>
            <tr>
              <Th>{t("fields.name")}</Th>
              <Th>{t("fields.contactName")}</Th>
              <Th>{t("fields.phone")}</Th>
              <Th>{t("fields.city")}</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((vendor) => (
              <tr key={vendor.id}>
                <Td>
                  <span className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`${base}/${vendor.id}`}
                      className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                    >
                      {vendor.name}
                    </Link>
                    {vendor.active ? null : <Badge>{t("off")}</Badge>}
                  </span>
                  {vendor.code ? (
                    <span className="block text-sm text-muted">
                      <bdi dir="ltr">{vendor.code}</bdi>
                    </span>
                  ) : null}
                </Td>
                <Td>{vendor.contactName ?? ""}</Td>
                <Td>{vendor.phone ? <bdi dir="ltr">{vendor.phone}</bdi> : ""}</Td>
                <Td>{[vendor.city, vendor.region].filter(Boolean).join(", ")}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </>
  );
}
