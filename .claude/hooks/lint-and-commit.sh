#!/usr/bin/env bash
# PostToolUse hook for Edit|Write|MultiEdit: lint the changed file, then commit it if lint passes.
# Exit 0 = nothing to report. Exit 2 = problem, stderr is shown to Claude so it can fix it.
# Set CLAUDE_AUTOCOMMIT=off to lint only (no commit). Never uses --no-verify: lefthook always runs.
set -uo pipefail

input="$(cat)"
file="$(printf '%s' "$input" | jq -r '.tool_input.file_path // empty')"
[ -n "$file" ] || exit 0

root="$(git -C "$(dirname "$file")" rev-parse --show-toplevel 2>/dev/null)" || exit 0
cd "$root" || exit 0
rel="${file#"$root"/}"
[ -f "$rel" ] || exit 0

# Only code that has a linter. Everything else (docs, SQL, config, memory) is committed by hand.
case "$rel" in
  *.ts | *.tsx | *.js | *.mjs | *.cjs) kind=js ;;
  *.sh) kind=sh ;;
  *) exit 0 ;;
esac

# Never touch secrets, ignored files or personal reference material.
case "$rel" in
  *.env | .env* | *.sops.* | *.key | *.pem | reference/* | node_modules/* | .claude/*) exit 0 ;;
esac
git check-ignore -q -- "$rel" && exit 0

fail() {
  printf 'lint-and-commit: %s\n' "$1" >&2
  [ -n "${2:-}" ] && printf '%s\n' "$2" >&2
  exit 2
}

if [ "$kind" = js ]; then
  out="$(pnpm exec eslint --no-warn-ignored -- "$rel" 2>&1)" || fail "eslint failed for $rel, fix it before moving on (not committed)." "$out"
  out="$(pnpm exec prettier --check -- "$rel" 2>&1)" || fail "prettier check failed for $rel; run: pnpm exec prettier --write $rel (not committed)." "$out"
else
  out="$(bash -n "$rel" 2>&1)" || fail "bash syntax error in $rel (not committed)." "$out"
  if command -v shellcheck >/dev/null 2>&1; then
    out="$(shellcheck -- "$rel" 2>&1)" || fail "shellcheck failed for $rel (not committed)." "$out"
  fi
fi

[ "${CLAUDE_AUTOCOMMIT:-on}" = off ] && exit 0

# Skip if nothing changed against HEAD (tracked) and the file is not new.
if git ls-files --error-unmatch -- "$rel" >/dev/null 2>&1 && git diff --quiet HEAD -- "$rel"; then
  exit 0
fi

case "$rel" in
  */test/* | */tests/* | *.test.* | *.spec.*) type=test ;;
  *) type=chore ;;
esac
subject="$type: update $rel"
[ "${#subject}" -gt 100 ] && subject="${subject:0:97}..."

# Commit only this path so other staged or unstaged work is never swept in.
git add -- "$rel" || fail "git add failed for $rel."
if ! out="$(git commit -q -m "$subject" -- "$rel" 2>&1)"; then
  git reset -q -- "$rel" 2>/dev/null
  fail "commit hooks rejected $rel (lefthook: guards, prettier, commitlint). Nothing was committed." "$out"
fi
exit 0
