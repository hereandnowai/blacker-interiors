Negative fixtures for the rule guards. Each file must make exactly one guard fail. `tooling/test-guards.sh` copies them into a throwaway git repo and asserts the failure, so this directory is excluded from the real scans.

The licence guard is tested with listings instead of files to scan: `bad-licences.json` (a non-commercial licence) and `bad-licences-and.json` (an "A and B" expression with one part not allowed) must fail, `good-licences.json` (every allowed form) must pass.
