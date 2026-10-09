# The state holds the tunnel secret and connector token, so it lives outside the repository working tree
# (the gitleaks guard scans the whole directory, ignored files included). First use on a machine:
#   tofu init -backend-config="path=$HOME/designos-keys/tofu/cloudflare.tfstate"
# CI runs `tofu init -backend=false`, which ignores this block.
terraform {
  backend "local" {}
}
