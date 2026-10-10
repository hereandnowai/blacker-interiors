"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};
const orNull = (text: string): string | null => (text === "" ? null : text);

/** What the billing form answers with when it is refused: a key under `billing.errors`. */
export interface BillingState {
  error?: string;
}

/**
 * Saves the workspace's billing settings as a whole. An empty field means "not set"; a way to pay (UPI, bank) is
 * either filled in or left out altogether. The API checks all of it again.
 */
export async function saveBillingSettings(
  _previous: BillingState,
  formData: FormData,
): Promise<BillingState> {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  const page = `/t/${slug}/settings/billing`;
  const taxNumber = read(formData, "taxNumber").replace(/\s+/g, "");
  if (taxNumber !== "" && !/^[A-Za-z0-9]{5,20}$/.test(taxNumber)) return { error: "taxNumber" };
  const serviceCode = read(formData, "serviceCode");
  if (serviceCode !== "" && !/^[0-9]{4,8}$/.test(serviceCode)) return { error: "serviceCode" };
  const upiAddress = read(formData, "upiAddress");
  const upiName = read(formData, "upiName");
  if ((upiAddress === "") !== (upiName === "")) return { error: "upiBoth" };
  if (upiAddress !== "" && !/^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,63}$/.test(upiAddress))
    return { error: "upi" };
  const bank = {
    accountName: read(formData, "bankAccountName"),
    accountNumber: read(formData, "bankAccountNumber"),
    bankName: read(formData, "bankName"),
  };
  const bankGiven = Object.values(bank).filter((value) => value !== "").length;
  const branch = read(formData, "bankBranch");
  const code = read(formData, "bankCode").replace(/\s+/g, "");
  if (bankGiven !== 0 && bankGiven !== 3) return { error: "bankAll" };
  if (bankGiven === 0 && (branch !== "" || code !== "")) return { error: "bankAll" };
  if (bankGiven === 3 && !/^[A-Za-z0-9 ]{4,40}$/.test(bank.accountNumber)) return { error: "bankNumber" };
  if (code !== "" && !/^[A-Za-z0-9]{4,20}$/.test(code)) return { error: "bankCode" };
  const prefixes = {
    tax_invoice: read(formData, "prefixTaxInvoice"),
    proforma: read(formData, "prefixProforma"),
    receipt: read(formData, "prefixReceipt"),
    credit_note: read(formData, "prefixCreditNote"),
  };
  if (!Object.values(prefixes).every((prefix) => /^[A-Za-z0-9]{1,6}$/.test(prefix)))
    return { error: "prefix" };
  const contractPrefix = read(formData, "contractPrefix");
  if (!/^[A-Za-z0-9]{1,8}$/.test(contractPrefix)) return { error: "prefix" };
  const dueDays = read(formData, "dueDays");
  if (!/^\d{1,3}$/.test(dueDays) || Number(dueDays) > 365) return { error: "dueDays" };
  const month = read(formData, "financialYearStartMonth");
  if (month !== "" && !/^([1-9]|1[0-2])$/.test(month)) return { error: "generic" };
  const ledgers = {
    sales: read(formData, "ledgerSales"),
    cgst: read(formData, "ledgerCgst"),
    sgst: read(formData, "ledgerSgst"),
    igst: read(formData, "ledgerIgst"),
    vat: read(formData, "ledgerVat"),
    rounding: read(formData, "ledgerRounding"),
  };
  if (!Object.values(ledgers).every((name) => name !== "" && name.length <= 100)) return { error: "ledger" };
  const result = await rawApi<unknown>("/billing-settings", slug, {
    method: "PUT",
    body: {
      taxNumber: orNull(taxNumber),
      serviceCode: orNull(serviceCode),
      upi: upiAddress === "" ? null : { address: upiAddress, payeeName: upiName },
      bank: bankGiven === 0 ? null : { ...bank, branch: orNull(branch), code: orNull(code) },
      prefixes,
      contractPrefix,
      dueDays: Number(dueDays),
      financialYearStartMonth: month === "" ? null : Number(month),
      ledgers,
    },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status !== 200) return { error: "generic" };
  revalidatePath(page);
  redirect(`${page}?saved=1`);
}
