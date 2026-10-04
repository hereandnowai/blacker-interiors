# Mail authentication for the platform sending domain (PRD 5): SPF, DKIM (records copied from the provider) and DMARC.
resource "cloudflare_dns_record" "spf" {
  zone_id = var.zone_id
  name    = var.base_domain
  type    = "TXT"
  content = "\"v=spf1 ${join(" ", [for i in var.email.spf_includes : "include:${i}"])} ~all\""
  ttl     = 3600
  comment = "SPF (managed by OpenTofu)"
}

resource "cloudflare_dns_record" "dkim" {
  for_each = var.email.dkim_cnames

  zone_id = var.zone_id
  name    = "${each.key}.${var.base_domain}"
  type    = "CNAME"
  content = each.value
  proxied = false # DKIM records must not be proxied
  ttl     = 3600
  comment = "DKIM (managed by OpenTofu)"
}

resource "cloudflare_dns_record" "dmarc" {
  zone_id = var.zone_id
  name    = "_dmarc.${var.base_domain}"
  type    = "TXT"
  content = "\"v=DMARC1; p=${var.email.dmarc_policy};${var.email.dmarc_rua != "" ? " rua=mailto:${var.email.dmarc_rua};" : ""} adkim=s; aspf=s; pct=100\""
  ttl     = 3600
  comment = "DMARC (managed by OpenTofu)"
}
