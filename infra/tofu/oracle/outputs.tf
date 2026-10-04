output "public_ip" {
  value       = oci_core_instance.node_b.public_ip
  description = "Node B's public address: the WireGuard endpoint Node A dials (set PEER_ENDPOINT to this and the port)."
}

output "wireguard_endpoint" {
  value = "${oci_core_instance.node_b.public_ip}:${var.wireguard_port}"
}

output "data_device" {
  value       = "/dev/oracleoci/oraclevdb"
  description = "Format and mount this at /srv/designos on first boot."
}
