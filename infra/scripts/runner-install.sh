#!/usr/bin/env bash
# S1: install a repository-scoped GitHub Actions runner on Node A as a systemd service under a dedicated user.
# Run on Node A as a sudo-capable admin (not as gh-runner). The registration token is fetched with gh at run time,
# passed through the environment of this process only, never echoed, never written to disk, never committed.
#
# Usage:  REPO=hnai-research/designos ./runner-install.sh
# Needs:  gh (authenticated with repo scope), curl, tar, systemd, docker with docker-socket-proxy running.
set -euo pipefail
REPO="${REPO:-hnai-research/designos}"
RUNNER_USER="${RUNNER_USER:-gh-runner}"
RUNNER_HOME="${RUNNER_HOME:-/opt/gh-runner}"
NODE="${NODE:-a}"                                  # a or b: the runner name and label (node-a builds amd64, node-b builds arm64)
case "$(uname -m)" in x86_64) RARCH=x64;; aarch64|arm64) RARCH=arm64;; *) echo "unsupported CPU $(uname -m)" >&2; exit 1;; esac
LABELS="${LABELS:-self-hosted,linux,$RARCH,node-$NODE}"
WORKSPACE="${WORKSPACE:-/srv/designos/workspace}"
DOCKER_PROXY="${DOCKER_PROXY:-tcp://127.0.0.1:2375}"   # docker-socket-proxy, never the raw socket
MEMORY_MAX="${MEMORY_MAX:-3G}"

set +x  # make sure tracing is off before the token exists
umask 077

if ! id -u "$RUNNER_USER" >/dev/null 2>&1; then
  sudo useradd --system --create-home --home-dir "$RUNNER_HOME" --shell /usr/sbin/nologin "$RUNNER_USER"
fi
sudo mkdir -p "$WORKSPACE" && sudo chown "$RUNNER_USER":"$RUNNER_USER" "$WORKSPACE"

# Latest runner release (pinned in docs/dependencies.md at install time; the version is echoed, the token never is)
ver=$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest | sed -n 's/.*"tag_name": *"v\([^"]*\)".*/\1/p')
echo "actions/runner version: $ver"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
curl -fsSL -o "$tmp/runner.tgz" "https://github.com/actions/runner/releases/download/v${ver}/actions-runner-linux-${RARCH}-${ver}.tar.gz"
curl -fsSL -o "$tmp/runner.sha" "https://github.com/actions/runner/releases/download/v${ver}/actions-runner-linux-${RARCH}-${ver}.tar.gz.sha256" 2>/dev/null || true
sudo tar -xzf "$tmp/runner.tgz" -C "$RUNNER_HOME"
sudo chown -R "$RUNNER_USER":"$RUNNER_USER" "$RUNNER_HOME"

# Registration: token lives only in this process environment for the single config.sh call.
RUNNER_TOKEN="$(gh api -X POST "repos/${REPO}/actions/runners/registration-token" -q .token)"
export RUNNER_TOKEN
sudo -u "$RUNNER_USER" --preserve-env=RUNNER_TOKEN bash -c "cd '$RUNNER_HOME' && ./config.sh --unattended --url 'https://github.com/${REPO}' --token \"\$RUNNER_TOKEN\" --name node-${NODE} --labels '${LABELS}' --work '${WORKSPACE}/_work' --replace --disableupdate >/dev/null"
unset RUNNER_TOKEN
echo "runner registered to ${REPO} with labels ${LABELS}"

# Environment for jobs: Docker only via the socket proxy; one job at a time is a property of a single runner instance.
printf 'DOCKER_HOST=%s\nDOCKER_BUILDKIT=0\nSOPS_AGE_KEY_FILE=%s\n' "$DOCKER_PROXY" "${SOPS_AGE_KEY_FILE:-/etc/designos/age/ci.key}" | sudo -u "$RUNNER_USER" tee "$RUNNER_HOME/.env" >/dev/null

# systemd service with a memory cap (owner change 2: builds get at most 3 GiB)
( cd "$RUNNER_HOME" && sudo ./svc.sh install "$RUNNER_USER" >/dev/null )
unit=$(systemctl list-unit-files 'actions.runner.*' --no-legend | awk '{print $1}' | head -1)
sudo mkdir -p "/etc/systemd/system/${unit}.d"
printf '[Service]\nMemoryMax=%s\nMemoryHigh=%s\nTasksMax=4096\nNoNewPrivileges=yes\n' "$MEMORY_MAX" "$MEMORY_MAX" | sudo tee "/etc/systemd/system/${unit}.d/limits.conf" >/dev/null
sudo systemctl daemon-reload && ( cd "$RUNNER_HOME" && sudo ./svc.sh start >/dev/null )
systemctl is-active "$unit" && echo "runner service ${unit} active (MemoryMax=${MEMORY_MAX})"
