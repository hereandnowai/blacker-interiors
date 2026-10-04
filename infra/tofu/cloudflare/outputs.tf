output "tunnel_id" {
  value = cloudflare_zero_trust_tunnel_cloudflared.main.id
}

output "tunnel_token" {
  description = "Token for cloudflared (TUNNEL_TOKEN). Treat as a secret: store it only in the sops-encrypted environment."
  value       = data.cloudflare_zero_trust_tunnel_cloudflared_token.main.token
  sensitive   = true
}

output "hostnames" {
  value = local.hosts
}

output "backup_bucket" {
  value = cloudflare_r2_bucket.backups.name
}
