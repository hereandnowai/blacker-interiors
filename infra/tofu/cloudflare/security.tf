# Edge settings that apply to every hostname on the zone.
resource "cloudflare_zone_setting" "always_use_https" {
  zone_id    = var.zone_id
  setting_id = "always_use_https"
  value      = "on"
}

resource "cloudflare_zone_setting" "min_tls_version" {
  zone_id    = var.zone_id
  setting_id = "min_tls_version"
  value      = "1.2"
}

resource "cloudflare_zone_setting" "tls_1_3" {
  zone_id    = var.zone_id
  setting_id = "tls_1_3"
  value      = "on"
}

resource "cloudflare_zone_setting" "automatic_https_rewrites" {
  zone_id    = var.zone_id
  setting_id = "automatic_https_rewrites"
  value      = "on"
}

# Brute-force protection on the paths that check credentials. The Free plan allows a single rule with a 10 second window.
resource "cloudflare_ruleset" "auth_ratelimit" {
  zone_id     = var.zone_id
  name        = "DesignOS sign-in rate limit"
  description = "Throttle credential-checking endpoints per client IP"
  kind        = "zone"
  phase       = "http_ratelimit"

  rules = [{
    action      = "block"
    description = "Sign-in and token endpoints"
    enabled     = true
    expression = join(" or ", [
      "(http.host eq \"${local.hosts.auth}\" and starts_with(http.request.uri.path, \"/realms/\") and http.request.method eq \"POST\")",
      "(http.host eq \"${local.hosts.platform}\" and http.request.uri.path eq \"/auth/login\")",
    ])
    ratelimit = {
      characteristics     = ["cf.colo.id", "ip.src"]
      period              = 10
      requests_per_period = var.ratelimit_requests
      mitigation_timeout  = 10
    }
  }]
}
