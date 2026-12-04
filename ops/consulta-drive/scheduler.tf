# Módulo isolado de homologação. O serviço dedicado deve exigir autenticação IAM.
variable "project" { type = string }
variable "region" { type = string }
variable "service_name" { type = string }
variable "service_uri" { type = string }
variable "scheduler_service_account" { type = string }

resource "google_cloud_run_v2_service_iam_member" "invoker" {
  project  = var.project
  location = var.region
  name     = var.service_name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${var.scheduler_service_account}"
}

resource "google_cloud_scheduler_job" "consulta" {
  project          = var.project
  region           = var.region
  name             = "prisma-consulta-homolog"
  schedule         = "0 22 * * *"
  time_zone        = "America/Sao_Paulo"
  paused           = true
  attempt_deadline = "300s"
  retry_config {
    retry_count          = 3
    min_backoff_duration = "60s"
    max_backoff_duration = "600s"
  }
  http_target {
    http_method = "POST"
    uri         = "${var.service_uri}/publish"
    oidc_token {
      service_account_email = var.scheduler_service_account
      audience              = var.service_uri
    }
  }
}
