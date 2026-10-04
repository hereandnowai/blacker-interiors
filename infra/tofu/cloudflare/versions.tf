terraform {
  required_version = ">= 1.10.0"

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "5.27.0" # exact pin (docs/dependencies.md); upgrades are reviewed changes
    }
    random = {
      source  = "hashicorp/random"
      version = "3.8.1"
    }
  }
}

# Credentials come from the environment (CLOUDFLARE_API_TOKEN), never from files in git.
provider "cloudflare" {}
