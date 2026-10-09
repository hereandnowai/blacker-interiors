import { getTranslations } from "next-intl/server";
import { rawApi } from "@/lib/api";
import { errorReportCsv } from "@/lib/import-report";
import type { ImportDetail } from "@/lib/imports";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The rows of an import that have problems, as a CSV file to fix and upload again. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string; id: string }> },
): Promise<Response> {
  const { slug, id } = await context.params;
  if (!SLUG.test(slug) || !UUID.test(id)) return new Response(null, { status: 404 });
  const result = await rawApi<ImportDetail>(`/lead-imports/${id}`, slug);
  if (!result) return new Response(null, { status: 401 });
  if (result.status !== 200) return new Response(null, { status: result.status });
  const t = await getTranslations("imports");
  const csv = errorReportCsv(
    (result.body as ImportDetail).errorRows,
    (code) => (t.has(`rowErrors.${code}`) ? t(`rowErrors.${code}`) : code),
    [t("row"), t("problems")],
  );
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="rows-with-problems.csv"',
      "Cache-Control": "no-store",
    },
  });
}
