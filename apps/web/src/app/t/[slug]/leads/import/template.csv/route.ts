import { rawApi } from "@/lib/api";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** A starter CSV file with the column names the import understands and one example row. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  if (!SLUG.test(slug)) return new Response(null, { status: 404 });
  const result = await rawApi<{ template: string }>("/lead-imports", slug);
  if (!result) return new Response(null, { status: 401 });
  if (result.status !== 200) return new Response(null, { status: result.status });
  return new Response((result.body as { template: string }).template, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="leads-template.csv"',
      "Cache-Control": "no-store",
    },
  });
}
