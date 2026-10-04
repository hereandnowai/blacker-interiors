#!/usr/bin/env bash
# S11: private CA plus a server certificate (Node B) and a client certificate (Node A) for pgBackRest's TLS protocol.
# The server only accepts the client certificate whose common name is node-a, and only for the designos stanza
# (tls-server-auth in node-b/pgbackrest/server.conf). Keys are written with mode 600 and never printed.
#
#   pgbackrest-certs.sh <output-dir> [server-name ...]
#
# Server names go into the certificate's subject alternative names; the client verifies the name it dials, so include
# the WireGuard address of Node B (default 10.88.0.2) and any DNS name used. Store the resulting files in sops, not git.
set -euo pipefail
out="${1:?output directory}"; shift || true
names=("$@"); [ ${#names[@]} -gt 0 ] || names=("10.88.0.2")
days="${CERT_DAYS:-1825}"
umask 077
mkdir -p "$out/server" "$out/client"
san=""; i=0
for n in "${names[@]}"; do
  i=$((i+1))
  if [[ "$n" =~ ^[0-9.]+$ ]]; then san+="IP.$i = $n"$'\n'; else san+="DNS.$i = $n"$'\n'; fi
done
cat >"$out/server.ext" <<EXT
subjectAltName = @alt
extendedKeyUsage = serverAuth
[alt]
$san
EXT
printf 'extendedKeyUsage = clientAuth\n' >"$out/client.ext"

openssl req -x509 -newkey rsa:4096 -nodes -days "$days" -subj "/CN=designos-backup-ca" \
  -keyout "$out/ca.key" -out "$out/ca.crt" 2>/dev/null
mk() { # name cn ext
  openssl req -newkey rsa:4096 -nodes -subj "/CN=$2" -keyout "$out/$1.key" -out "$out/$1.csr" 2>/dev/null
  openssl x509 -req -in "$out/$1.csr" -CA "$out/ca.crt" -CAkey "$out/ca.key" -CAcreateserial -days "$days" \
    -extfile "$3" -out "$out/$1.crt" 2>/dev/null
}
mk server node-b "$out/server.ext"
mk client node-a "$out/client.ext"
rm -f "$out"/*.csr "$out"/*.ext "$out"/ca.srl
# Each node gets only its own material: the CA key stays offline with you.
cp "$out/ca.crt" "$out/server/ca.crt"; mv "$out/server.crt" "$out/server/server.crt"; mv "$out/server.key" "$out/server/server.key"
cp "$out/ca.crt" "$out/client/ca.crt"; mv "$out/client.crt" "$out/client/client.crt"; mv "$out/client.key" "$out/client/client.key"
chmod 644 "$out"/server/*.crt "$out"/client/*.crt; chmod 600 "$out"/server/*.key "$out"/client/*.key "$out/ca.key"
echo "created: $out/server (for Node B), $out/client (for Node A); keep $out/ca.key offline"
