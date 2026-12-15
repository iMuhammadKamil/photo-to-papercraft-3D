import "server-only";
import {
  GENERATION_STAGES,
  type GenerationStageCode,
  type GenerationStageNumber,
  type GenerationStageStatus,
  type QualityLevel,
} from "@/shared/types/domain";

export interface InitialJobStageRecord {
  stageNumber: GenerationStageNumber;
  stageCode: GenerationStageCode;
  stageLabel: string;
  status: GenerationStageStatus;
}

export interface EnqueueGenerationJobPayload {
  jobId: string;
  uploadedImageId: string;
  qualityLevel: QualityLevel;
  resumeFromStage?: GenerationStageNumber;
}

export interface JobQueuePort {
  enqueueGeneration(payload: EnqueueGenerationJobPayload): Promise<void>;
  cancelGeneration(jobId: string): Promise<boolean>;
}

/**
 * Produces the canonical 9-stage rows (Stage 1..9) for a newly created GenerationJob.
 */
export function buildInitialJobStages(): InitialJobStageRecord[] {
  return GENERATION_STAGES.map((s) => ({
    stageNumber: s.number,
    stageCode: s.code,
    stageLabel: s.label,
    status: "PENDING",
  }));
}

/**
 * Master Plan Section 4.2 & 15.2 rule:
 * Never switch providers or auto-retry for invalid API credentials (401/403),
 * insufficient credits/billing (402), bad request/unsupported images (400/422).
 * Only transient upstream outages (network error, 408, 429, 5xx) are eligible.
 */
export function isEligibleTransientProviderFailure(
  httpStatus?: number | null
): boolean {
  if (httpStatus == null) return true; // Network timeout / DNS / socket error
  if (
    httpStatus === 400 ||
    httpStatus === 401 ||
    httpStatus === 402 ||
    httpStatus === 403 ||
    httpStatus === 404 ||
    httpStatus === 422
  ) {
    return false;
  }
  return httpStatus === 408 || httpStatus === 429 || httpStatus >= 500;
}
