export const ENV = Symbol("ENV");
export const DB = Symbol("DB");
export const VALKEY = Symbol("VALKEY");
export const PRINCIPAL_RESOLVER = Symbol("PRINCIPAL_RESOLVER");
export const METRICS = Symbol("METRICS");
export const TRACING = Symbol("TRACING");
/** Map tile provider (`null` when maps are off) and the cache in front of it. */
export const MAP_TILES = Symbol("MAP_TILES");
export const TILE_CACHE = Symbol("TILE_CACHE");
/** Counters behind the public endpoints (enquiry form): rate limits and single-use captcha solutions. */
export const RATE_LIMITER = Symbol("RATE_LIMITER");
/** Hands long work (imports) to the worker. */
export const JOB_QUEUE = Symbol("JOB_QUEUE");
/** The object store (`packages/integrations/storage`): the self-hosted SeaweedFS in production. */
export const STORAGE = Symbol("STORAGE");
/** The approved models and chains (`config/ai-models.allowlist.json`). The API calls no model; it reads the file to
 * know each task's final path and to refuse a worker's report that names a model outside it. */
export const AI_ALLOWLIST = Symbol("AI_ALLOWLIST");
