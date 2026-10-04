variable "tenancy_ocid" {
  type        = string
  description = "Tenancy OCID (Oracle console, Profile, Tenancy). Also used as the compartment unless compartment_ocid is set."
}

variable "compartment_ocid" {
  type        = string
  default     = null
  description = "Compartment for all resources; defaults to the tenancy root."
}

variable "region" {
  type        = string
  description = "Home region chosen when the Oracle account was created (Q2). Always Free resources must live in it."
}

variable "availability_domain_index" {
  type        = number
  default     = 0
  description = "Which availability domain to try. Some regions have one; if A1 capacity is short, try another."
}

variable "ssh_public_key" {
  type        = string
  description = "Public key authorised for the ubuntu user. Admin SSH normally runs over Tailscale after first login."
}

variable "name" {
  type    = string
  default = "designos-node-b"
}

variable "wireguard_port" {
  type        = number
  default     = 51820
  description = "The only public inbound port (UDP). Node A has a dynamic home address, so the source is not restricted."
}

variable "ssh_allowed_cidrs" {
  type        = list(string)
  default     = []
  description = "Closed by default. Add your current address as a /32 for the first login, apply, then remove it again."
}

variable "ocpus" {
  type    = number
  default = 4
  validation {
    condition     = var.ocpus >= 1 && var.ocpus <= 4
    error_message = "Always Free A1 allows at most 4 OCPUs across the tenancy."
  }
}

variable "memory_gb" {
  type    = number
  default = 24
  validation {
    condition     = var.memory_gb >= 1 && var.memory_gb <= 24
    error_message = "Always Free A1 allows at most 24 GB across the tenancy."
  }
}

variable "boot_volume_gb" {
  type    = number
  default = 50
}

variable "data_volume_gb" {
  type        = number
  default     = 100
  description = "Postgres standby, pgBackRest repository and object replica. Boot plus data must stay within the 200 GB Always Free block storage."
  validation {
    condition     = var.data_volume_gb >= 50
    error_message = "The data volume must be at least 50 GB (Oracle minimum)."
  }
}

variable "vcn_cidr" {
  type    = string
  default = "10.99.0.0/24"
}
