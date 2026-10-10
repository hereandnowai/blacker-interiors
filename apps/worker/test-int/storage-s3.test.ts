import { randomUUID } from "node:crypto";
import { createS3Store } from "@designos/integrations-storage";
import { describe, expect, it } from "vitest";

// Needs the data stack's SeaweedFS (`bash infra/scripts/dev-up.sh`); CI has it. This is the real store behind the
// adapter that the unit tests exercise against a stand-in: the same calls the API and the worker make for PDFs.
// The store is started with the keys `dev` / `dev` (infra/compose/node-a/data.yml).
const endpoint = `http://127.0.0.1:${process.env.S3_PORT ?? "58333"}`;

describe("the object store (SeaweedFS over S3)", () => {
  it("makes its bucket when it is missing, and stores, returns and removes a file", async () => {
    const store = createS3Store({
      endpoint,
      // A bucket of this run's own: the first write finds it missing and makes it.
      bucket: `designos-test-${randomUUID().slice(0, 8)}`,
      accessKeyId: "dev",
      secretAccessKey: "dev",
    });
    const key = `tenants/${randomUUID()}/quotes/${randomUUID()}/${randomUUID()}.pdf`;
    const body = new TextEncoder().encode(`%PDF-1.7 ${"x".repeat(100_000)}`);
    expect(await store.get(key)).toBeNull();
    await store.put(key, body, "application/pdf");
    const got = await store.get(key);
    expect(got?.contentType).toBe("application/pdf");
    expect(got?.body.length).toBe(body.length);
    expect(Buffer.compare(Buffer.from(got?.body ?? []), Buffer.from(body))).toBe(0);
    // Written again under the same key: the newer file is what comes back.
    await store.put(key, new TextEncoder().encode("%PDF-1.7 newer"), "application/pdf");
    expect(new TextDecoder().decode((await store.get(key))?.body)).toBe("%PDF-1.7 newer");
    await store.delete(key);
    await store.delete(key);
    expect(await store.get(key)).toBeNull();
  }, 30_000);
});

describe("the object store's keys", () => {
  it("refuses a request signed with keys it does not know", async () => {
    const stranger = createS3Store({
      endpoint,
      bucket: "designos-test-stranger",
      accessKeyId: "not-the-key",
      secretAccessKey: "not-the-secret",
    });
    await expect(stranger.put("a/b.txt", new TextEncoder().encode("x"), "text/plain")).rejects.toMatchObject({
      reason: "unavailable",
    });
  }, 30_000);
});
