import { AwsClient } from "aws4fetch";

/**
 * The object store behind an adapter (PRD 4.5: every external service has an adapter, a mock and a self-hosted
 * path). Files the app makes or is given (quote PDFs, logos, later plans and decks) live in the workspace's own
 * SeaweedFS, reached through its S3 interface inside the private network; nothing is sent to a cloud store, so
 * there is no quota to meter. `memory` keeps objects in the process for tests and development.
 *
 * Keys are made by the app, never taken from a request as they are: `isSafeKey` is the last check before one is
 * used in an address.
 */
export interface StoredObject {
  body: Uint8Array;
  contentType: string;
}

export interface ObjectStore {
  readonly kind: "s3" | "memory";
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  /** The object, or null when there is none under the key. */
  get(key: string): Promise<StoredObject | null>;
  /** Removes the object; removing one that is not there is not an error. */
  delete(key: string): Promise<void>;
}

export class StorageError extends Error {
  constructor(
    message: string,
    /** `invalid`: not a key the store accepts. `unavailable`: the store could not be reached or refused. */
    readonly reason: "invalid" | "unavailable",
  ) {
    super(message);
  }
}

const KEY = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;

/** True for a relative path of plain names: no leading slash, no empty or dotted segment, at most 512 characters. */
export const isSafeKey = (key: string): boolean => key.length <= 512 && KEY.test(key) && !key.includes("..");

const checked = (key: string): string => {
  if (!isSafeKey(key)) throw new StorageError("Not a key the store accepts", "invalid");
  return key;
};

/** Runs `work` as a promise, so that a refused key rejects like every other failure instead of throwing at once. */
const attempt = <T>(work: () => T): Promise<T> =>
  new Promise((resolve) => {
    resolve(work());
  });

/** Objects kept in memory, with a way to look at what is there. */
export function createMemoryStore(): ObjectStore & { keys(): string[] } {
  const objects = new Map<string, StoredObject>();
  return {
    kind: "memory",
    put: (key, body, contentType) =>
      attempt(() => {
        objects.set(checked(key), { body: Uint8Array.from(body), contentType });
      }),
    get: (key) =>
      attempt(() => {
        const found = objects.get(checked(key));
        return found ? { body: Uint8Array.from(found.body), contentType: found.contentType } : null;
      }),
    delete: (key) =>
      attempt(() => {
        objects.delete(checked(key));
      }),
    keys: () => [...objects.keys()].sort(),
  };
}

export interface S3Options {
  /** The S3 endpoint of the store, for example `http://seaweedfs:8333`. */
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** SeaweedFS does not care; a signature needs one. */
  region?: string;
  /** Replaces `fetch` in tests. */
  fetch?: (request: Request) => Promise<Response>;
  timeoutMs?: number;
}

/**
 * The S3 interface of the self-hosted store, with path-style addresses (`<endpoint>/<bucket>/<key>`) and signed
 * requests. The bucket is made the first time it turns out to be missing.
 */
export function createS3Store(o: S3Options): ObjectStore {
  // The name goes into every address, so it must be plain; how long it has to be is the store's own business.
  if (!/^[a-z0-9]([a-z0-9.-]{0,61}[a-z0-9])?$/.test(o.bucket) || o.bucket.includes(".."))
    throw new StorageError("Not a bucket name", "invalid");
  const base = `${o.endpoint.replace(/\/+$/, "")}/${o.bucket}`;
  const client = new AwsClient({
    accessKeyId: o.accessKeyId,
    secretAccessKey: o.secretAccessKey,
    service: "s3",
    region: o.region ?? "us-east-1",
  });
  const send = o.fetch ?? ((request: Request) => fetch(request));

  const call = async (
    method: "GET" | "PUT" | "DELETE",
    url: string,
    body?: Uint8Array,
    contentType?: string,
  ): Promise<Response> => {
    try {
      const request = await client.sign(url, {
        method,
        ...(body ? { body: Uint8Array.from(body) } : {}),
        headers: contentType ? { "content-type": contentType } : {},
        signal: AbortSignal.timeout(o.timeoutMs ?? 15_000),
      });
      return await send(request);
    } catch (err) {
      throw new StorageError(
        `The object store could not be reached: ${(err as Error).message}`,
        "unavailable",
      );
    }
  };
  /** A refusal with the store's own words, which say why (a wrong key, no such bucket, ...). */
  const refused = async (what: string, response: Response): Promise<StorageError> => {
    const said = (await response.text().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 300);
    return new StorageError(
      `The object store refused to ${what} (${String(response.status)})${said ? `: ${said}` : ""}`,
      "unavailable",
    );
  };

  return {
    kind: "s3",
    async put(key, body, contentType) {
      const url = `${base}/${checked(key)}`;
      let response = await call("PUT", url, body, contentType);
      if (response.status === 404) {
        // No bucket yet: make it and try once more. "Already there" is as good as made.
        const made = await call("PUT", base);
        if (!made.ok && made.status !== 409) throw await refused("make the bucket", made);
        response = await call("PUT", url, body, contentType);
      }
      if (!response.ok) throw await refused("store the object", response);
    },
    async get(key) {
      const response = await call("GET", `${base}/${checked(key)}`);
      if (response.status === 404) return null;
      if (!response.ok) throw await refused("read the object", response);
      return {
        body: new Uint8Array(await response.arrayBuffer()),
        contentType: response.headers.get("content-type") ?? "application/octet-stream",
      };
    },
    async delete(key) {
      const response = await call("DELETE", `${base}/${checked(key)}`);
      if (!response.ok && response.status !== 404) throw await refused("remove the object", response);
    },
  };
}
