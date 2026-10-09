locals {
  hosts = {
    platform          = "${var.host_labels.platform}.${var.base_domain}"
    staging           = "${var.host_labels.staging}.${var.base_domain}"
    auth              = "${var.host_labels.auth}.${var.base_domain}"
    customer_fallback = "${var.host_labels.customer_fallback}.${var.base_domain}"
  }
}

# ---- Tunnel: the only way in. No inbound ports are open on Node A or Node B. ----
# TODO(owner, 2026-10-09): switch to random_bytes and rotate. random_id prints its id (the secret, base64url) in
# apply logs, and the current secret was pasted into a chat. Deferred by the owner; rotating restarts the connector.
resource "random_id" "tunnel_secret" {
  byte_length = 32
}

resource "cloudflare_zero_trust_tunnel_cloudflared" "main" {
  account_id    = var.account_id
  name          = var.tunnel_name
  config_src    = "cloudflare" # ingress is managed here, not in a local file
  tunnel_secret = random_id.tunnel_secret.b64_std
}

resource "cloudflare_zero_trust_tunnel_cloudflared_config" "main" {
  account_id = var.account_id
  tunnel_id  = cloudflare_zero_trust_tunnel_cloudflared.main.id

  config = {
    ingress = [
      { hostname = local.hosts.platform, service = var.origins.web },
      # Staging has its own Keycloak under /kc on the staging hostname, so no extra hostname or certificate is needed.
      { hostname = local.hosts.staging, path = "^/kc(/|$)", service = var.origins.staging_auth },
      { hostname = local.hosts.staging, service = var.origins.staging_web },
      { hostname = local.hosts.auth, service = var.origins.auth },
      # Cloudflare for SaaS sends tenant custom hostnames to this origin with the original Host header preserved.
      { hostname = local.hosts.customer_fallback, service = var.origins.web },
      { service = "http_status:404" }, # anything else: no tenant, no information
    ]
  }
}

data "cloudflare_zero_trust_tunnel_cloudflared_token" "main" {
  account_id = var.account_id
  tunnel_id  = cloudflare_zero_trust_tunnel_cloudflared.main.id
}

# ---- DNS: every hostname is a proxied CNAME to the tunnel ----
resource "cloudflare_dns_record" "tunnel" {
  for_each = local.hosts

  zone_id = var.zone_id
  name    = each.value
  type    = "CNAME"
  content = "${cloudflare_zero_trust_tunnel_cloudflared.main.id}.cfargotunnel.com"
  proxied = true
  ttl     = 1 # automatic
  comment = "DesignOS ${each.key} (managed by OpenTofu)"
}

# ---- Cloudflare for SaaS: tenant custom hostnames resolve to this origin ----
resource "cloudflare_custom_hostname_fallback_origin" "main" {
  zone_id = var.zone_id
  origin  = local.hosts.customer_fallback

  depends_on = [cloudflare_dns_record.tunnel]
}
