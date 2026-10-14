#!/usr/bin/env bash
# Installs a self-hosted GitHub Actions runner for DesignOS on Node A (docs/runbooks/ci-runner.md): a repository-scoped
# runner under a user of its own (no sudo, no Docker, nothing of the person who installs it can be read), as a
# systemd service with a cap on memory and a low share of CPU and disk, so that the live apps on the same machine
# keep the room they need. At the end it sends the repository's CI to it (variable CI_RUNNER=self) and starts a run.
#
# Run on Node A as the admin user (asks for the sudo password once):  bash ~/designos/runner-install.sh
# Needs: gh logged in with access to the repository, curl, tar, systemd. Safe to run again (it re-registers).
# The registration token is fetched with gh, lives only in this process's environment, and is never printed.
set -euo pipefail
REPO="${REPO:-hnai-research/designos}"
NAME="${NAME:-designos-ci-node-a}"
LABELS="${LABELS:-self-hosted,linux,x64,designos-ci}"
RUNNER_USER="${RUNNER_USER:-gh-runner}"
RUNNER_HOME="${RUNNER_HOME:-/opt/gh-runner}"
WORK="${WORK:-/srv/designos/ci}"
MEMORY_MAX="${MEMORY_MAX:-8G}"
CPU_QUOTA="${CPU_QUOTA:-600%}"   # at most six of the sixteen cores
BRANCH="${BRANCH:-feat/phase-1-s1-design-system}"
SEND_CI="${SEND_CI:-1}"           # 0 for a deploy runner: leaves the repository's CI where it is
DOCKER_PROXY="${DOCKER_PROXY:-}"   # a deploy runner reaches Docker only through the filter (runner-proxy.yml)
# Pinned: the version and the checksum GitHub publishes in its release notes. The runner updates itself later.
VERSION=2.338.0
SHA256=af4b794c1bc41d73d40535e3fe092a39f9679cd8d965954c2aca25a05ca41d32

[ "$(uname -m)" = x86_64 ] || { echo "this script is for an x86-64 machine (Node A)"; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "gh is not logged in: run 'gh auth login' first"; exit 1; }
gh api "repos/${REPO}" --jq .full_name >/dev/null || { echo "gh cannot see ${REPO}"; exit 1; }
set +x
umask 077
echo "== 1/5 the runner's own user and folders (sudo asks for your password once)"
sudo -v
if ! id -u "$RUNNER_USER" >/dev/null 2>&1; then
  sudo useradd --system --create-home --home-dir "$RUNNER_HOME" --shell /usr/sbin/nologin "$RUNNER_USER"
fi
sudo mkdir -p "$WORK" && sudo chown "$RUNNER_USER:$RUNNER_USER" "$WORK" && sudo chmod 750 "$WORK"
sudo chmod 750 "$RUNNER_HOME"

echo "== 2/5 actions/runner $VERSION, checked against its published checksum"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
curl -fsSL -o "$tmp/runner.tgz" "https://github.com/actions/runner/releases/download/v${VERSION}/actions-runner-linux-x64-${VERSION}.tar.gz"
echo "$SHA256  $tmp/runner.tgz" | sha256sum -c --quiet -
unit="actions.runner.${REPO//\//-}.${NAME}.service"
if systemctl list-unit-files "$unit" --no-legend 2>/dev/null | grep -q .; then
  sudo bash -c "cd '$RUNNER_HOME' && ./svc.sh stop && ./svc.sh uninstall" >/dev/null 2>&1 || true
fi
sudo tar -xzf "$tmp/runner.tgz" -C "$RUNNER_HOME"
sudo chown -R "$RUNNER_USER:$RUNNER_USER" "$RUNNER_HOME"

echo "== 3/5 registering with ${REPO} as ${NAME} (${LABELS})"
RUNNER_TOKEN="$(gh api -X POST "repos/${REPO}/actions/runners/registration-token" -q .token)"
export RUNNER_TOKEN
sudo -u "$RUNNER_USER" --preserve-env=RUNNER_TOKEN bash -c "cd '$RUNNER_HOME' && ./config.sh --unattended \
  --url 'https://github.com/${REPO}' --token \"\$RUNNER_TOKEN\" --name '$NAME' --labels '$LABELS' \
  --work '$WORK' --replace >/dev/null"
unset RUNNER_TOKEN
# What every job sees: Node prefers IPv4 (this machine's IPv6 route to some download sites hangs).
{
  printf 'NODE_OPTIONS=--dns-result-order=ipv4first\n'
  if [ -n "$DOCKER_PROXY" ]; then printf 'DOCKER_HOST=%s\nDOCKER_BUILDKIT=0\n' "$DOCKER_PROXY"; fi
} | sudo -u "$RUNNER_USER" tee "$RUNNER_HOME/.env" >/dev/null

echo "== 4/5 the service, with its limits (only on this runner's own service)"
# The runner's folder belongs to its own user: only root and that user can enter it.
sudo bash -c "cd '$RUNNER_HOME' && ./svc.sh install '$RUNNER_USER'" >/dev/null
sudo mkdir -p "/etc/systemd/system/${unit}.d"
printf '[Service]\nMemoryMax=%s\nMemoryHigh=%s\nCPUQuota=%s\nCPUWeight=20\nIOWeight=20\nNice=10\nTasksMax=4096\nNoNewPrivileges=yes\n' \
  "$MEMORY_MAX" "$MEMORY_MAX" "$CPU_QUOTA" | sudo tee "/etc/systemd/system/${unit}.d/limits.conf" >/dev/null
sudo systemctl daemon-reload
sudo bash -c "cd '$RUNNER_HOME' && ./svc.sh start" >/dev/null
sleep 3
systemctl is-active --quiet "$unit" || { echo "the service did not start: journalctl -u $unit"; exit 1; }
echo "runner service $unit is running (memory at most $MEMORY_MAX, CPU at most $CPU_QUOTA)"

if [ "$SEND_CI" = 1 ]; then
  echo "== 5/5 sending the repository's CI to this runner, and a first run"
  gh variable set CI_RUNNER --body self --repo "$REPO" >/dev/null
  gh workflow run ci.yml --repo "$REPO" --ref "$BRANCH" >/dev/null
  echo "DONE. The first run is on its way: https://github.com/${REPO}/actions"
else
  echo "DONE. The repository's CI was left where it is (SEND_CI=0)."
fi
echo "To send CI back to GitHub's machines: gh variable set CI_RUNNER --body hosted --repo ${REPO}"
