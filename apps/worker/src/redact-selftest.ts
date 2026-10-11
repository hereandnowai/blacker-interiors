import { redactSelfTest } from "@designos/integrations-redact";

/**
 * Proves that this installation can cover personal text on a plan (`node --import tsx src/redact-selftest.ts`):
 * see `redactSelfTest`. Exits with 1 and the reason when anything is missing.
 */
redactSelfTest()
  .then((said) => {
    console.log(said);
  })
  .catch((err: unknown) => {
    console.error(`redact selftest failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
