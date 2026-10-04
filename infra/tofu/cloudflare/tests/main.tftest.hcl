# Unit tests with mocked providers: no credentials, no network. Run: tofu test
mock_provider "cloudflare" {}
mock_provider "random" {}

variables {
  account_id  = "00000000000000000000000000000000"
  zone_id     = "11111111111111111111111111111111"
  base_domain = "example.test"
  email = {
    dkim_cnames  = { "brevo1._domainkey" = "b1.dkim.example.invalid" }
    dmarc_policy = "quarantine"
    dmarc_rua    = "dmarc@example.test"
  }
}

run "hostnames_are_one_level_deep_and_proxied_cnames_to_the_tunnel" {
  command = plan

  assert {
    condition     = alltrue([for k, h in local.hosts : length(split(".", trimsuffix(h, ".example.test"))) == 1 && endswith(h, ".example.test")])
    error_message = "every platform hostname must be exactly one label below the base domain (Universal SSL covers one level)"
  }
  assert {
    condition     = alltrue([for r in values(cloudflare_dns_record.tunnel) : r.type == "CNAME" && r.proxied == true])
    error_message = "tunnel hostnames must be proxied CNAMEs"
  }
  assert {
    condition     = length(cloudflare_dns_record.tunnel) == 4
    error_message = "platform, staging, auth and customer fallback hostnames are all published"
  }
}

run "tunnel_ingress_ends_with_a_404_catch_all_and_exposes_no_other_hosts" {
  command = plan

  assert {
    condition     = length(cloudflare_zero_trust_tunnel_cloudflared_config.main.config.ingress) == 6
    error_message = "four hostnames, the staging identity path, and the catch-all"
  }
  assert {
    condition     = cloudflare_zero_trust_tunnel_cloudflared_config.main.config.ingress[5].service == "http_status:404"
    error_message = "the last ingress rule must answer 404 so unknown hosts learn nothing"
  }
  assert {
    condition     = alltrue([for r in slice(cloudflare_zero_trust_tunnel_cloudflared_config.main.config.ingress, 0, 5) : can(regex("^http://", r.service))])
    error_message = "origins are plain http inside the tunnel and never an external address"
  }
  assert {
    condition     = cloudflare_zero_trust_tunnel_cloudflared.main.config_src == "cloudflare"
    error_message = "ingress is managed by OpenTofu, not by a local file on the node"
  }
}

run "staging_identity_provider_is_routed_by_path_before_the_staging_app" {
  command = plan

  assert {
    condition     = cloudflare_zero_trust_tunnel_cloudflared_config.main.config.ingress[1].path == "^/kc(/|$)" && cloudflare_zero_trust_tunnel_cloudflared_config.main.config.ingress[1].hostname == cloudflare_zero_trust_tunnel_cloudflared_config.main.config.ingress[2].hostname
    error_message = "the /kc rule must precede the staging catch-all for the same host, or Cloudflare would never reach it"
  }
}

run "fallback_origin_is_the_customer_host" {
  command = plan

  assert {
    condition     = cloudflare_custom_hostname_fallback_origin.main.origin == "customers.example.test"
    error_message = "tenant custom hostnames must resolve to the fallback origin"
  }
}

run "email_authentication_records" {
  command = plan

  assert {
    condition     = strcontains(cloudflare_dns_record.spf.content, "include:spf.brevo.com") && strcontains(cloudflare_dns_record.spf.content, "~all")
    error_message = "SPF includes the transactional provider and ends in softfail"
  }
  assert {
    condition     = alltrue([for r in values(cloudflare_dns_record.dkim) : r.proxied == false])
    error_message = "DKIM CNAMEs must never be proxied"
  }
  assert {
    condition     = strcontains(cloudflare_dns_record.dmarc.content, "p=quarantine") && strcontains(cloudflare_dns_record.dmarc.content, "adkim=s") && strcontains(cloudflare_dns_record.dmarc.content, "rua=mailto:dmarc@example.test")
    error_message = "DMARC starts at quarantine with strict alignment and a report address"
  }
}

run "backups_bucket_has_guardrails_but_does_not_own_retention" {
  command = plan

  assert {
    condition     = cloudflare_r2_bucket_lifecycle.backups.rules[0].abort_multipart_uploads_transition.condition.max_age == 86400
    error_message = "incomplete multipart uploads are aborted after one day"
  }
  assert {
    condition     = cloudflare_r2_bucket_lifecycle.backups.rules[1].delete_objects_transition.condition.max_age >= 35 * 86400
    error_message = "the backstop must outlast every pgBackRest retention window, or it would delete backups the restore test needs"
  }
}

run "sign_in_rate_limit_targets_credential_endpoints" {
  command = plan

  assert {
    condition     = cloudflare_ruleset.auth_ratelimit.phase == "http_ratelimit" && cloudflare_ruleset.auth_ratelimit.rules[0].action == "block"
    error_message = "rate limiting blocks over-limit clients"
  }
  assert {
    condition     = strcontains(cloudflare_ruleset.auth_ratelimit.rules[0].expression, "/realms/") && strcontains(cloudflare_ruleset.auth_ratelimit.rules[0].expression, "/auth/login")
    error_message = "both the identity provider and the sign-in redirect are covered"
  }
  assert {
    condition     = cloudflare_ruleset.auth_ratelimit.rules[0].ratelimit.period == 10
    error_message = "the Free plan only allows a 10 second window"
  }
}

run "rejects_a_nested_host_label" {
  command = plan
  variables {
    host_labels = { auth = "auth.designos" }
  }
  expect_failures = [var.host_labels]
}

run "rejects_an_invalid_dmarc_policy" {
  command = plan
  variables {
    email = { dmarc_policy = "yolo" }
  }
  expect_failures = [var.email]
}

run "rejects_a_backstop_shorter_than_the_restore_test_history" {
  command = plan
  variables {
    backup_backstop_days = 14
  }
  expect_failures = [var.backup_backstop_days]
}
