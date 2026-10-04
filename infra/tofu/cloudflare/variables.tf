variable "account_id" {
  description = "Cloudflare account id."
  type        = string
}

variable "zone_id" {
  description = "Zone id of the platform base domain."
  type        = string
}

variable "base_domain" {
  description = "Platform base domain (PLATFORM_BASE_DOMAIN). Every hostname below is exactly one label deeper (PRD 5)."
  type        = string
  validation {
    condition     = can(regex("^[a-z0-9-]+(\\.[a-z0-9-]+)+$", var.base_domain))
    error_message = "base_domain must be a plain domain such as example.com."
  }
}

variable "host_labels" {
  description = "One-level host labels for the platform hostnames."
  type = object({
    platform          = optional(string, "designos")
    staging           = optional(string, "designos-staging")
    auth              = optional(string, "designos-auth")
    customer_fallback = optional(string, "customers")
  })
  default = {}
  validation {
    condition     = alltrue([for l in values(var.host_labels) : can(regex("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$", l))])
    error_message = "Host labels must be a single DNS label (no dots)."
  }
}

variable "tunnel_name" {
  type    = string
  default = "designos-prod"
}

variable "origins" {
  description = "Service URLs reachable from cloudflared on Node A (compose service names on the shared network)."
  type = object({
    web          = optional(string, "http://web:3000")
    staging_web  = optional(string, "http://staging-web:3000")
    staging_auth = optional(string, "http://staging-keycloak:8080")
    auth         = optional(string, "http://keycloak:8080")
  })
  default = {}
}

variable "backup_bucket_name" {
  type    = string
  default = "designos-backups"
}

variable "backup_backstop_days" {
  description = "Safety cap only: pgBackRest enforces real retention; this stops unbounded growth if its expiry ever fails."
  type        = number
  default     = 40
  validation {
    condition     = var.backup_backstop_days >= 35
    error_message = "The backstop must exceed every pgBackRest retention window (restore tests need 35 days of history)."
  }
}

variable "ratelimit_requests" {
  description = "Requests per 10 seconds per IP on sign-in paths. The Free plan allows one rule with a 10 second period."
  type        = number
  default     = 30
}

variable "email" {
  description = "Mail authentication records for the platform sending domain."
  type = object({
    spf_includes = optional(list(string), ["spf.brevo.com"])
    dkim_cnames  = optional(map(string), {})      # name => target, copied from the Brevo domain setup page
    dmarc_policy = optional(string, "quarantine") # move to "reject" after two clean weeks
    dmarc_rua    = optional(string, "")
  })
  default = {}
  validation {
    condition     = contains(["none", "quarantine", "reject"], var.email.dmarc_policy)
    error_message = "dmarc_policy must be none, quarantine or reject."
  }
}
