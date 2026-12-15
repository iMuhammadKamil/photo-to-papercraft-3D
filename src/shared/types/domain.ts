/**
 * Shared domain constants and TypeScript types aligned with the
 * Kami 3D Papercraft Studio Master Project Plan.
 * Safe to import in both server modules and client UI components.
 */

export const USER_ROLES = ["USER", "ADMIN"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const USER_STATUSES = [
  "ACTIVE",
  "SUSPENDED",
  "PENDING_DELETION",
  "DELETED",
] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const THEME_PREFERENCES = ["LIGHT", "DARK", "SYSTEM"] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

export const QUALITY_LEVELS = ["SIMPLE", "STANDARD", "DETAILED"] as const;
export type QualityLevel = (typeof QUALITY_LEVELS)[number];

export const SUBJECT_CATEGORIES = [
  "ANIMAL",
  "HUMAN_FIGURE",
  "PLANT",
  "VEHICLE",
  "BUILDING",
  "FURNITURE",
  "MACHINE",
  "ELECTRONICS",
  "MONUMENT",
  "OTHER",
] as const;
export type SubjectCategory = (typeof SUBJECT_CATEGORIES)[number];

export const IMAGE_SUITABILITY_STATUSES = [
  "PENDING",
  "ELIGIBLE",
  "REJECTED",
] as const;
export type ImageSuitabilityStatus =
  (typeof IMAGE_SUITABILITY_STATUSES)[number];

export const GENERATION_STAGE_STATUSES = [
  "PENDING",
  "IN_PROGRESS",
  "COMPLETED",
  "FAILED",
] as const;
export type GenerationStageStatus =
  (typeof GENERATION_STAGE_STATUSES)[number];

export const GENERATION_JOB_STATUSES = [
  "PENDING",
  "IN_PROGRESS",
  "COMPLETED",
  "FAILED",
  "CANCELED",
] as const;
export type GenerationJobStatus = (typeof GENERATION_JOB_STATUSES)[number];

/**
 * Exact 9-stage generation progress sequence mandated by Master Plan Section 14.
 */
export const GENERATION_STAGES = [
  { number: 1, code: "IMAGE_UPLOADING", label: "Image Uploading" },
  { number: 2, code: "IMAGE_ANALYZING", label: "Image Analyzing" },
  {
    number: 3,
    code: "LEARNING_INFO_GENERATING",
    label: "Learning Information Generating",
  },
  { number: 4, code: "MODEL_3D_GENERATING", label: "3D Model Generating" },
  { number: 5, code: "GEOMETRY_PROCESSING", label: "Geometry Processing" },
  {
    number: 6,
    code: "PAPERCRAFT_SHEETS_GENERATING",
    label: "2D Papercraft Sheets Generating",
  },
  {
    number: 7,
    code: "ASSEMBLY_GUIDE_GENERATING",
    label: "Assembly Guide Generating",
  },
  {
    number: 8,
    code: "FINAL_QUALITY_CHECKING",
    label: "Final Quality Checking",
  },
  { number: 9, code: "COMPLETED", label: "Completed" },
] as const;

export type GenerationStageCode = (typeof GENERATION_STAGES)[number]["code"];
export type GenerationStageNumber =
  (typeof GENERATION_STAGES)[number]["number"];

export const PAPER_SIZES = ["A4"] as const;
export type PaperSize = (typeof PAPER_SIZES)[number];

export const SHEET_ORIENTATIONS = ["PORTRAIT", "LANDSCAPE"] as const;
export type SheetOrientation = (typeof SHEET_ORIENTATIONS)[number];

export const MODEL_EXPORT_FORMATS = ["GLB", "OBJ", "STL"] as const;
export type ModelExportFormat = (typeof MODEL_EXPORT_FORMATS)[number];

export const NOTIFICATION_TYPES = [
  "GENERATION_COMPLETED",
  "GENERATION_FAILED",
  "SYSTEM",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
