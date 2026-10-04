#!/usr/bin/env bash
# S2 host hardening for Node A (Ubuntu 24.04). Run as root on Node A once, then verify with `ufw status verbose`.
# Policy: default deny inbound; allow only on tailscale0 (admin SSH); unattended-upgrades; chrony; SSH key-only; fail2ban installed, armed only if public SSH ever exists.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run as root"; exit 1; }
apt-get update -y
DEBIAN_FRONTEND=noninteractive apt-get install -y ufw unattended-upgrades chrony fail2ban smartmontools

# Firewall: nothing inbound except tailscale0. Outbound open (cloudflared, WireGuard, apt, Groq/AI Studio).
ufw --force reset
ufw default deny incoming
ufw default allow outgoing
ufw allow in on tailscale0
ufw --force enable

# SSH: key-only, no root, no passwords.
install -d /etc/ssh/sshd_config.d
cat >/etc/ssh/sshd_config.d/10-designos-hardening.conf <<'CONF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
PubkeyAuthentication yes
MaxAuthTries 3
X11Forwarding no
CONF
sshd -t && systemctl reload ssh

# Automatic security updates, time sync.
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
CONF
systemctl enable --now unattended-upgrades chrony smartmontools

# fail2ban is installed but disabled: no public SSH is expected (Tailscale only). Enable only if that ever changes.
systemctl disable --now fail2ban || true

echo "--- verification"
ufw status verbose | head -8
sshd -T | grep -E "^(passwordauthentication|permitrootlogin) "
systemctl is-active unattended-upgrades chrony
chronyc tracking | grep -E "Leap status|System time" || true
