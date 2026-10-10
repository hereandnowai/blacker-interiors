import { rawApiBytes } from "@/lib/api";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** The file the API has for each button of the export form. */
const FILES: Readonly<Record<string, string>> = {
  invoices: "invoices.csv",
  payments: "payments.csv",
  tally: "tally.xml",
};

/**
 * An export for the accountant as a file to save: invoices and credit notes, or payments, as CSV, or the Tally
 * vouchers. The form on the Invoices page asks this address (same origin); the API behind it checks the session,
 * that the reader bills, and the days asked for. What cannot be answered goes back to the page, which says why.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  if (!SLUG.test(slug)) return new Response(null, { status: 400 });
  const page = `/t/${slug}/invoices`;
  const back = (location: string): Response =>
    new Response(null, { status: 303, headers: { Location: location } });
  const query = new URL(request.url).searchParams;
  const file = FILES[query.get("kind") ?? ""];
  const from = query.get("from") ?? "";
  const to = query.get("to") ?? "";
  if (!file || !DAY.test(from) || !DAY.test(to)) return back(`${page}?export=range`);
  const res = await rawApiBytes(`/exports/${file}?from=${from}&to=${to}`, slug);
  if (!res || res.status === 401) return back(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (res.status === 400) return back(`${page}?export=range`);
  if (res.status !== 200) return new Response(null, { status: res.status });
  return new Response(new Uint8Array(res.body), {
    status: 200,
    headers: {
      "Content-Type": file.endsWith(".xml") ? "application/xml; charset=utf-8" : "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file.replace(".", `-${from}-to-${to}.`)}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
