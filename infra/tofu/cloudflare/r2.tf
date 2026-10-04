# Encrypted offsite copy of the database backups (pgBackRest repo2). The free tier is 10 GB; QuotaCounter alerts at 8 GB.
resource "cloudflare_r2_bucket" "backups" {
  account_id = var.account_id
  name       = var.backup_bucket_name
  location   = "apac" # nearest to the primary site; the data is encrypted client-side before upload
}

# pgBackRest owns retention (full backups and WAL). These rules are guardrails that bound the bucket if that ever fails.
resource "cloudflare_r2_bucket_lifecycle" "backups" {
  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.backups.name

  rules = [
    {
      id      = "abort-incomplete-multipart-uploads"
      enabled = true
      conditions = {
        prefix = ""
      }
      abort_multipart_uploads_transition = {
        condition = {
          type    = "Age"
          max_age = 86400 # 1 day
        }
      }
    },
    {
      id      = "backstop-expiry"
      enabled = true
      conditions = {
        prefix = ""
      }
      delete_objects_transition = {
        condition = {
          type    = "Age"
          max_age = var.backup_backstop_days * 86400
        }
      }
    },
  ]
}
