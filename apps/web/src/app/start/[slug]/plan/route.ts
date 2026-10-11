import { answer, callVisit, fromOwnPage, passOn, SLUG } from "@/lib/plan-start";

export const dynamic = "force-dynamic";

const MAX_BYTES = 10_000_000;

/**
 * The visitor's plan: the picture as the body of the request, and in `X-Crop` the part of it they kept. Passed
 * on to the API as it is; what kind of file it is, is decided there by its first bytes.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  if (!SLUG.test(slug)) return answer(404, {});
  if (!fromOwnPage(request)) return answer(403, { error: { code: "not_this_site" } });
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BYTES) return answer(400, { error: { code: "file_too_large" } });
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length === 0) return answer(400, { error: { code: "file_missing" } });
  if (bytes.length > MAX_BYTES) return answer(400, { error: { code: "file_too_large" } });
  const contentType = request.headers.get("content-type") === "image/png" ? "image/png" : "image/jpeg";
  const crop = request.headers.get("x-crop");
  return passOn(
    await callVisit(slug, request, "/picture", {
      method: "POST",
      raw: { bytes, contentType },
      headers: crop && crop.length <= 300 ? { "X-Crop": crop } : {},
    }),
  );
}
