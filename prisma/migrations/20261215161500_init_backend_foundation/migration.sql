-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('USER', 'ADMIN');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'PENDING_DELETION', 'DELETED');

-- CreateEnum
CREATE TYPE "ThemePreference" AS ENUM ('LIGHT', 'DARK', 'SYSTEM');

-- CreateEnum
CREATE TYPE "QualityLevel" AS ENUM ('SIMPLE', 'STANDARD', 'DETAILED');

-- CreateEnum
CREATE TYPE "SubjectCategory" AS ENUM ('ANIMAL', 'HUMAN_FIGURE', 'PLANT', 'VEHICLE', 'BUILDING', 'FURNITURE', 'MACHINE', 'ELECTRONICS', 'MONUMENT', 'OTHER');

-- CreateEnum
CREATE TYPE "ImageSuitabilityStatus" AS ENUM ('PENDING', 'ELIGIBLE', 'REJECTED');

-- CreateEnum
CREATE TYPE "GenerationJobStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'FAILED', 'CANCELED');

-- CreateEnum
CREATE TYPE "GenerationStageStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "SheetOrientation" AS ENUM ('PORTRAIT', 'LANDSCAPE');

-- CreateEnum
CREATE TYPE "AiEngineType" AS ENUM ('VISION', 'LEARNING', 'IMAGE_TO_3D');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('GENERATION_COMPLETED', 'GENERATION_FAILED', 'SYSTEM');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "email_verified" BOOLEAN NOT NULL DEFAULT false,
    "password_hash" TEXT,
    "name" TEXT,
    "avatar_url" TEXT,
    "role" "UserRole" NOT NULL DEFAULT 'USER',
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "theme_preference" "ThemePreference" NOT NULL DEFAULT 'SYSTEM',
    "notify_in_app" BOOLEAN NOT NULL DEFAULT true,
    "notify_email" BOOLEAN NOT NULL DEFAULT true,
    "notify_browser" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_accounts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_account_id" TEXT NOT NULL,
    "access_token_enc" TEXT,
    "refresh_token_enc" TEXT,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "auth_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_accessed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "guest_sessions" (
    "id" UUID NOT NULL,
    "session_token_hash" TEXT NOT NULL,
    "demo_generations_used" INTEGER NOT NULL DEFAULT 0,
    "ip_hash" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "guest_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "uploaded_images" (
    "id" UUID NOT NULL,
    "owner_user_id" UUID,
    "guest_session_id" UUID,
    "storage_key" TEXT NOT NULL,
    "original_file_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "width_px" INTEGER,
    "height_px" INTEGER,
    "sha256_hash" TEXT NOT NULL,
    "suitability_status" "ImageSuitabilityStatus" NOT NULL DEFAULT 'PENDING',
    "rejection_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "uploaded_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generation_jobs" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "guest_session_id" UUID,
    "uploaded_image_id" UUID NOT NULL,
    "quality_level" "QualityLevel" NOT NULL,
    "status" "GenerationJobStatus" NOT NULL DEFAULT 'PENDING',
    "current_stage" INTEGER NOT NULL DEFAULT 1,
    "is_retry_eligible" BOOLEAN NOT NULL DEFAULT false,
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "error_code" TEXT,
    "user_facing_error" TEXT,
    "checkpoint_json" JSONB,
    "total_cost_usd" DECIMAL(10,6) NOT NULL DEFAULT 0,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "generation_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generation_job_stages" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "stage_number" INTEGER NOT NULL,
    "stage_code" TEXT NOT NULL,
    "stage_label" TEXT NOT NULL,
    "status" "GenerationStageStatus" NOT NULL DEFAULT 'PENDING',
    "provider_used" TEXT,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "duration_ms" INTEGER,
    "error_detail" TEXT,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "generation_job_stages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provider_usage_ledger" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "engine_type" "AiEngineType" NOT NULL,
    "provider_name" TEXT NOT NULL,
    "is_backup_failover" BOOLEAN NOT NULL DEFAULT false,
    "units_consumed" INTEGER,
    "cost_usd" DECIMAL(10,6) NOT NULL DEFAULT 0,
    "http_status" INTEGER,
    "succeeded" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "provider_usage_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "projects" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "generation_job_id" UUID NOT NULL,
    "uploaded_image_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "subject_category" "SubjectCategory" NOT NULL DEFAULT 'OTHER',
    "quality_level" "QualityLevel" NOT NULL,
    "subject_summary" TEXT NOT NULL,
    "educational_overview" TEXT NOT NULL,
    "is_private" BOOLEAN NOT NULL DEFAULT true,
    "total_storage_bytes" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generated_models_3d" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "glb_storage_key" TEXT NOT NULL,
    "glb_size_bytes" INTEGER NOT NULL,
    "obj_storage_key" TEXT,
    "obj_size_bytes" INTEGER,
    "stl_storage_key" TEXT,
    "stl_size_bytes" INTEGER,
    "polygon_count" INTEGER NOT NULL,
    "parts_count" INTEGER NOT NULL,
    "is_manifold_validated" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "generated_models_3d_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "model_parts" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "part_code" TEXT NOT NULL,
    "mesh_node_name" TEXT NOT NULL,
    "color_hex" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "function_text" TEXT NOT NULL,
    "material_text" TEXT NOT NULL,
    "connections_summary" TEXT NOT NULL,
    "educational_facts" TEXT NOT NULL,
    "assembled_transform" JSONB NOT NULL,
    "explode_vector" JSONB NOT NULL,
    "sheet_number" INTEGER NOT NULL DEFAULT 1,
    "step_order" INTEGER NOT NULL DEFAULT 1,
    "polygon_count" INTEGER NOT NULL DEFAULT 0,
    "glue_tabs_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "model_parts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "part_connections" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "from_part_id" UUID NOT NULL,
    "to_part_id" UUID NOT NULL,
    "connection_label" TEXT,
    "anchor_from_json" JSONB NOT NULL,
    "anchor_to_json" JSONB NOT NULL,

    CONSTRAINT "part_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "papercraft_documents" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "pdf_storage_key" TEXT NOT NULL,
    "pdf_size_bytes" INTEGER NOT NULL,
    "paper_size" TEXT NOT NULL DEFAULT 'A4',
    "uniform_scale_factor" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "total_sheets" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "papercraft_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "papercraft_sheets" (
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "sheet_number" INTEGER NOT NULL,
    "orientation" "SheetOrientation" NOT NULL DEFAULT 'PORTRAIT',
    "preview_svg_storage_key" TEXT,
    "packed_part_codes_json" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "papercraft_sheets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assembly_guides" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "pdf_storage_key" TEXT NOT NULL,
    "pdf_size_bytes" INTEGER NOT NULL,
    "total_pages" INTEGER NOT NULL,
    "difficulty" TEXT NOT NULL DEFAULT 'Intermediate',
    "estimated_build_minutes" INTEGER NOT NULL DEFAULT 45,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assembly_guides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assembly_steps" (
    "id" UUID NOT NULL,
    "guide_id" UUID NOT NULL,
    "step_number" INTEGER NOT NULL,
    "target_part_id" UUID,
    "title" TEXT NOT NULL,
    "instruction_text" TEXT NOT NULL,
    "assembly_direction_json" JSONB,
    "reference_part_codes" JSONB,
    "diagram_svg_storage_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assembly_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monthly_usage_quotas" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "year_month" TEXT NOT NULL,
    "successful_generations" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "monthly_usage_quotas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "job_id" UUID,
    "type" "NotificationType" NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "read_at" TIMESTAMP(3),
    "email_sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_provider_configs" (
    "id" UUID NOT NULL,
    "engine_type" "AiEngineType" NOT NULL,
    "provider_key" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "is_backup" BOOLEAN NOT NULL DEFAULT false,
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "encrypted_api_key" TEXT,
    "last_health_status" TEXT,
    "last_health_checked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_provider_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_settings" (
    "key" TEXT NOT NULL,
    "value_json" JSONB NOT NULL,
    "description" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "admin_audit_logs" (
    "id" UUID NOT NULL,
    "admin_user_id" UUID,
    "action" TEXT NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" TEXT,
    "details_json" JSONB,
    "ip_address" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_role_status_idx" ON "users"("role", "status");

-- CreateIndex
CREATE INDEX "auth_accounts_user_id_idx" ON "auth_accounts"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "auth_accounts_provider_provider_account_id_key" ON "auth_accounts"("provider", "provider_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");

-- CreateIndex
CREATE INDEX "sessions_expires_at_idx" ON "sessions"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "guest_sessions_session_token_hash_key" ON "guest_sessions"("session_token_hash");

-- CreateIndex
CREATE INDEX "guest_sessions_expires_at_idx" ON "guest_sessions"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "uploaded_images_storage_key_key" ON "uploaded_images"("storage_key");

-- CreateIndex
CREATE INDEX "uploaded_images_owner_user_id_idx" ON "uploaded_images"("owner_user_id");

-- CreateIndex
CREATE INDEX "uploaded_images_guest_session_id_idx" ON "uploaded_images"("guest_session_id");

-- CreateIndex
CREATE INDEX "generation_jobs_user_id_created_at_idx" ON "generation_jobs"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "generation_jobs_guest_session_id_idx" ON "generation_jobs"("guest_session_id");

-- CreateIndex
CREATE INDEX "generation_jobs_status_created_at_idx" ON "generation_jobs"("status", "created_at");

-- CreateIndex
CREATE INDEX "generation_job_stages_job_id_idx" ON "generation_job_stages"("job_id");

-- CreateIndex
CREATE UNIQUE INDEX "generation_job_stages_job_id_stage_number_key" ON "generation_job_stages"("job_id", "stage_number");

-- CreateIndex
CREATE INDEX "provider_usage_ledger_job_id_idx" ON "provider_usage_ledger"("job_id");

-- CreateIndex
CREATE INDEX "provider_usage_ledger_provider_name_created_at_idx" ON "provider_usage_ledger"("provider_name", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "projects_generation_job_id_key" ON "projects"("generation_job_id");

-- CreateIndex
CREATE UNIQUE INDEX "projects_uploaded_image_id_key" ON "projects"("uploaded_image_id");

-- CreateIndex
CREATE INDEX "projects_user_id_created_at_idx" ON "projects"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "projects_subject_category_idx" ON "projects"("subject_category");

-- CreateIndex
CREATE UNIQUE INDEX "generated_models_3d_project_id_key" ON "generated_models_3d"("project_id");

-- CreateIndex
CREATE INDEX "model_parts_project_id_step_order_idx" ON "model_parts"("project_id", "step_order");

-- CreateIndex
CREATE UNIQUE INDEX "model_parts_project_id_part_code_key" ON "model_parts"("project_id", "part_code");

-- CreateIndex
CREATE INDEX "part_connections_project_id_idx" ON "part_connections"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "part_connections_project_id_from_part_id_to_part_id_key" ON "part_connections"("project_id", "from_part_id", "to_part_id");

-- CreateIndex
CREATE UNIQUE INDEX "papercraft_documents_project_id_key" ON "papercraft_documents"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "papercraft_sheets_document_id_sheet_number_key" ON "papercraft_sheets"("document_id", "sheet_number");

-- CreateIndex
CREATE UNIQUE INDEX "assembly_guides_project_id_key" ON "assembly_guides"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "assembly_steps_guide_id_step_number_key" ON "assembly_steps"("guide_id", "step_number");

-- CreateIndex
CREATE UNIQUE INDEX "monthly_usage_quotas_user_id_year_month_key" ON "monthly_usage_quotas"("user_id", "year_month");

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_created_at_idx" ON "notifications"("user_id", "read_at", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "ai_provider_configs_engine_type_provider_key_key" ON "ai_provider_configs"("engine_type", "provider_key");

-- CreateIndex
CREATE INDEX "admin_audit_logs_admin_user_id_created_at_idx" ON "admin_audit_logs"("admin_user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "admin_audit_logs_action_created_at_idx" ON "admin_audit_logs"("action", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "auth_accounts" ADD CONSTRAINT "auth_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "uploaded_images" ADD CONSTRAINT "uploaded_images_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "uploaded_images" ADD CONSTRAINT "uploaded_images_guest_session_id_fkey" FOREIGN KEY ("guest_session_id") REFERENCES "guest_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_jobs" ADD CONSTRAINT "generation_jobs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_jobs" ADD CONSTRAINT "generation_jobs_guest_session_id_fkey" FOREIGN KEY ("guest_session_id") REFERENCES "guest_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_jobs" ADD CONSTRAINT "generation_jobs_uploaded_image_id_fkey" FOREIGN KEY ("uploaded_image_id") REFERENCES "uploaded_images"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_job_stages" ADD CONSTRAINT "generation_job_stages_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "generation_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_usage_ledger" ADD CONSTRAINT "provider_usage_ledger_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "generation_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_generation_job_id_fkey" FOREIGN KEY ("generation_job_id") REFERENCES "generation_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_uploaded_image_id_fkey" FOREIGN KEY ("uploaded_image_id") REFERENCES "uploaded_images"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generated_models_3d" ADD CONSTRAINT "generated_models_3d_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "model_parts" ADD CONSTRAINT "model_parts_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "part_connections" ADD CONSTRAINT "part_connections_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "part_connections" ADD CONSTRAINT "part_connections_from_part_id_fkey" FOREIGN KEY ("from_part_id") REFERENCES "model_parts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "part_connections" ADD CONSTRAINT "part_connections_to_part_id_fkey" FOREIGN KEY ("to_part_id") REFERENCES "model_parts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "papercraft_documents" ADD CONSTRAINT "papercraft_documents_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "papercraft_sheets" ADD CONSTRAINT "papercraft_sheets_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "papercraft_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assembly_guides" ADD CONSTRAINT "assembly_guides_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assembly_steps" ADD CONSTRAINT "assembly_steps_guide_id_fkey" FOREIGN KEY ("guide_id") REFERENCES "assembly_guides"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assembly_steps" ADD CONSTRAINT "assembly_steps_target_part_id_fkey" FOREIGN KEY ("target_part_id") REFERENCES "model_parts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monthly_usage_quotas" ADD CONSTRAINT "monthly_usage_quotas_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "generation_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_audit_logs" ADD CONSTRAINT "admin_audit_logs_admin_user_id_fkey" FOREIGN KEY ("admin_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

