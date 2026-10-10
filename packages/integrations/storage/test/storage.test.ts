import { describe, expect, it } from "vitest";
import { createMemoryStore, createS3Store, isSafeKey, StorageError } from "../src/index.js";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const read = (body: Uint8Array | undefined): string => new TextDecoder().decode(body);

describe("keys", () => {
  it("are relative paths of plain names", () => {
    for (const good of ["a", "tenants/0b9f7c11/quotes/q1/v1-en.pdf", "a.b/c_d-e/f.png"])
      expect(isSafeKey(good), good).toBe(true);
    for (const bad of [
      "",
      "/a",
      "a/",
      "a//b",
      "../a",
      "a/../b",
      "a/.hidden",
      "a b",
      "a?x=1",
      "a%2e",
      "x".repeat(513),
    ])
      expect(isSafeKey(bad), bad).toBe(false);
  });
});

describe("the memory store", () => {
  it("keeps, returns and removes objects, as copies", async () => {
    const store = createMemoryStore();
    expect(store.kind).toBe("memory");
    const body = bytes("hello");
    await store.put("t/1/a.txt", body, "text/plain");
    body[0] = 0; // what was handed in can change afterwards without changing what is kept
    const got = await store.get("t/1/a.txt");
    expect(read(got?.body)).toBe("hello");
    expect(got?.contentType).toBe("text/plain");
    if (got) got.body[0] = 0;
    expect(read((await store.get("t/1/a.txt"))?.body)).toBe("hello");
    expect(await store.get("t/1/missing")).toBeNull();
    await store.put("t/1/b.txt", bytes("b"), "text/plain");
    expect(store.keys()).toEqual(["t/1/a.txt", "t/1/b.txt"]);
    await store.delete("t/1/a.txt");
    await store.delete("t/1/a.txt"); // not there any more: fine
    expect(store.keys()).toEqual(["t/1/b.txt"]);
    await expect(store.put("../x", bytes("x"), "text/plain")).rejects.toBeInstanceOf(StorageError);
    await expect(store.get("/x")).rejects.toMatchObject({ reason: "invalid" });
    await expect(store.delete("a//b")).rejects.toMatchObject({ reason: "invalid" });
  });
});

describe("the S3 store", () => {
  /** A stand-in for SeaweedFS: one bucket that may not exist yet, objects in a map, every request recorded. */
  const seaweed = (o: { bucket?: boolean; fail?: number } = {}) => {
    const objects = new Map<string, { body: Uint8Array; type: string }>();
    const seen: { method: string; path: string; signed: boolean; type: string | null }[] = [];
    let bucket = o.bucket ?? true;
    const fetchLike = async (request: Request): Promise<Response> => {
      const path = new URL(request.url).pathname;
      seen.push({
        method: request.method,
        path,
        signed: (request.headers.get("authorization") ?? "").startsWith("AWS4-HMAC-SHA256 Credential=key/"),
        type: request.headers.get("content-type"),
      });
      if (o.fail) return new Response("no", { status: o.fail });
      if (path === "/designos") {
        if (bucket) return new Response("exists", { status: 409 });
        bucket = true;
        return new Response(null, { status: 200 });
      }
      if (!bucket) return new Response("NoSuchBucket", { status: 404 });
      if (request.method === "PUT") {
        objects.set(path, {
          body: new Uint8Array(await request.arrayBuffer()),
          type: request.headers.get("content-type") ?? "",
        });
        return new Response(null, { status: 200 });
      }
      if (request.method === "DELETE") {
        return new Response(null, { status: objects.delete(path) ? 204 : 404 });
      }
      const found = objects.get(path);
      return found
        ? new Response(Uint8Array.from(found.body), { status: 200, headers: { "content-type": found.type } })
        : new Response("NoSuchKey", { status: 404 });
    };
    return { fetchLike, seen, objects };
  };
  const store = (fake: ReturnType<typeof seaweed>, endpoint = "http://seaweedfs:8333/") =>
    createS3Store({
      endpoint,
      bucket: "designos",
      accessKeyId: "key",
      secretAccessKey: "secret",
      fetch: fake.fetchLike,
    });

  it("stores, reads and removes objects with signed, path-style requests", async () => {
    const fake = seaweed();
    const s3 = store(fake);
    expect(s3.kind).toBe("s3");
    await s3.put("tenants/t1/quotes/q1/v1.pdf", bytes("%PDF-1.7"), "application/pdf");
    const got = await s3.get("tenants/t1/quotes/q1/v1.pdf");
    expect(read(got?.body)).toBe("%PDF-1.7");
    expect(got?.contentType).toBe("application/pdf");
    expect(await s3.get("tenants/t1/quotes/q1/v2.pdf")).toBeNull();
    await s3.delete("tenants/t1/quotes/q1/v1.pdf");
    await s3.delete("tenants/t1/quotes/q1/v1.pdf"); // gone already: fine
    expect(await s3.get("tenants/t1/quotes/q1/v1.pdf")).toBeNull();
    expect(fake.seen.map((r) => [r.method, r.path])).toEqual([
      ["PUT", "/designos/tenants/t1/quotes/q1/v1.pdf"],
      ["GET", "/designos/tenants/t1/quotes/q1/v1.pdf"],
      ["GET", "/designos/tenants/t1/quotes/q1/v2.pdf"],
      ["DELETE", "/designos/tenants/t1/quotes/q1/v1.pdf"],
      ["DELETE", "/designos/tenants/t1/quotes/q1/v1.pdf"],
      ["GET", "/designos/tenants/t1/quotes/q1/v1.pdf"],
    ]);
    expect(fake.seen.every((r) => r.signed)).toBe(true);
    expect(fake.seen[0]?.type).toBe("application/pdf");
  });

  it("makes the bucket the first time it is missing, and stores the object after all", async () => {
    const fake = seaweed({ bucket: false });
    const s3 = store(fake, "http://seaweedfs:8333");
    await s3.put("a/b.txt", bytes("x"), "text/plain");
    expect(fake.seen.map((r) => [r.method, r.path])).toEqual([
      ["PUT", "/designos/a/b.txt"],
      ["PUT", "/designos"],
      ["PUT", "/designos/a/b.txt"],
    ]);
    expect(read((await s3.get("a/b.txt"))?.body)).toBe("x");
  });

  it("says the store is unavailable when it refuses or cannot be reached, and never sends a bad key", async () => {
    const refusing = seaweed({ fail: 500 });
    const s3 = store(refusing);
    await expect(s3.put("a.txt", bytes("x"), "text/plain")).rejects.toMatchObject({ reason: "unavailable" });
    await expect(s3.get("a.txt")).rejects.toMatchObject({ reason: "unavailable" });
    await expect(s3.delete("a.txt")).rejects.toMatchObject({ reason: "unavailable" });

    const down = createS3Store({
      endpoint: "http://seaweedfs:8333",
      bucket: "designos",
      accessKeyId: "key",
      secretAccessKey: "secret",
      fetch: () => Promise.reject(new Error("connect ECONNREFUSED")),
    });
    await expect(down.get("a.txt")).rejects.toThrow(/could not be reached: connect ECONNREFUSED/);

    const fake = seaweed();
    await expect(store(fake).get("../secrets")).rejects.toMatchObject({ reason: "invalid" });
    await expect(store(fake).put("a b", bytes("x"), "text/plain")).rejects.toMatchObject({
      reason: "invalid",
    });
    expect(fake.seen).toEqual([]);
    for (const bucket of ["Bad Bucket", "", "-x", "a/b", "x..y", "../x"])
      expect(
        () => createS3Store({ endpoint: "http://x", bucket, accessKeyId: "k", secretAccessKey: "s" }),
        bucket,
      ).toThrow(StorageError);
    expect(
      createS3Store({ endpoint: "http://x", bucket: "x", accessKeyId: "k", secretAccessKey: "s" }).kind,
    ).toBe("s3");

    // A bucket that cannot be made is a refusal, not a silent loss.
    const noBucket = seaweed({ bucket: false });
    let calls = 0;
    const stubborn = createS3Store({
      endpoint: "http://seaweedfs:8333",
      bucket: "designos",
      accessKeyId: "key",
      secretAccessKey: "secret",
      fetch: (request) => {
        calls += 1;
        return calls === 2
          ? Promise.resolve(new Response("denied", { status: 403 }))
          : noBucket.fetchLike(request);
      },
    });
    await expect(stubborn.put("a.txt", bytes("x"), "text/plain")).rejects.toThrow(
      /make the bucket \(403\): denied/,
    );
  });
});
