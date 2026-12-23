import "server-only";
import { UPLOAD_CONSTRAINTS } from "@/server/config/constants";

/**
 * Slack allowed for the JSON envelope around the base64 image payload
 * (data-URL prefix, fileName, mimeType, detailLevel, presetHint fields).
 */
export const JSON_BODY_ENVELOPE_SLACK_BYTES = 64 * 1024;

/**
 * Maximum accepted request-body size for /api/analyze-image.
 * Derived from the upload byte limit: base64 inflates payload by 4/3.
 * The limit is enforced while streaming the request body — before any
 * JSON parsing — so an oversized body can never be fully buffered.
 */
export const MAX_ANALYZE_IMAGE_BODY_BYTES =
  Math.ceil(UPLOAD_CONSTRAINTS.MAX_FILE_SIZE_BYTES / 3) * 4 +
  JSON_BODY_ENVELOPE_SLACK_BYTES;
