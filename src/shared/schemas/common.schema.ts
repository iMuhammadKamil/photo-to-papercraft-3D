import { z } from "zod";
import {
  GENERATION_JOB_STATUSES,
  GENERATION_STAGE_STATUSES,
  MODEL_EXPORT_FORMATS,
  PAPER_SIZES,
  QUALITY_LEVELS,
  SHEET_ORIENTATIONS,
  SUBJECT_CATEGORIES,
  THEME_PREFERENCES,
  USER_ROLES,
} from "@/shared/types/domain";

export const uuidSchema = z.string().uuid("Invalid identifier format.");

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(12),
});

export const qualityLevelSchema = z.enum(QUALITY_LEVELS);
export const userRoleSchema = z.enum(USER_ROLES);
export const themePreferenceSchema = z.enum(THEME_PREFERENCES);
export const subjectCategorySchema = z.enum(SUBJECT_CATEGORIES);
export const generationJobStatusSchema = z.enum(GENERATION_JOB_STATUSES);
export const generationStageStatusSchema = z.enum(GENERATION_STAGE_STATUSES);
export const paperSizeSchema = z.enum(PAPER_SIZES);
export const sheetOrientationSchema = z.enum(SHEET_ORIENTATIONS);
export const modelExportFormatSchema = z.enum(MODEL_EXPORT_FORMATS);

export const generationStageNumberSchema = z
  .number()
  .int()
  .min(1)
  .max(9);

export const apiMetaSchema = z.object({
  requestId: z.string(),
  timestamp: z.string(),
});

export const apiErrorPayloadSchema = z.object({
  code: z.string(),
  message: z.string(),
  retryable: z.boolean().default(false),
  details: z.record(z.string(), z.unknown()).optional(),
});

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;
export type ApiMeta = z.infer<typeof apiMetaSchema>;
export type ApiErrorPayload = z.infer<typeof apiErrorPayloadSchema>;
