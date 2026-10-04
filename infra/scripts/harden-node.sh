#!/usr/bin/env bash
# S2/S10 host hardening for Node A and Node B (Ubuntu 24.04). Run as root once per node, then verify with `ufw status verbose`.
# NODE_ROLE=a (default) allows nothing inbound except tailscale0. NODE_ROLE=b also allows UDP ${WG_PORT:-51820} for WireGuard,
# the only public inbound port in the whole design (the Oracle security list mirrors it).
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
if [ "${NODE_ROLE:-a}" = b ]; then
  # Oracle's Ubuntu image ships persistent iptables rules that would fight ufw; ufw becomes the single owner.
  DEBIAN_FRONTEND=noninteractive apt-get purge -y netfilter-persistent iptables-persistent >/dev/null 2>&1 || true
  ufw allow in "${WG_PORT:-51820}/udp" comment 'WireGuard from Node A'
fi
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
