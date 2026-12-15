import "server-only";
import {
  type AllowedImageMimeType,
  UPLOAD_CONSTRAINTS,
} from "@/server/config/constants";
import { ValidationError } from "@/server/http/errors";
import { sha256Hex } from "@/server/security/crypto";

export interface ValidatedImageBuffer {
  detectedMimeType: AllowedImageMimeType;
  sizeBytes: number;
  sha256Hash: string;
}

function detectImageMagicMime(bytes: Uint8Array): AllowedImageMimeType | null {
  // JPEG: FF D8 FF
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // WebP: "RIFF" (0..3) + "WEBP" (8..11)
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

export function validateUploadedImageBuffer(
  buffer: Uint8Array,
  declaredMimeType?: string
): ValidatedImageBuffer {
  if (buffer.byteLength < UPLOAD_CONSTRAINTS.MIN_FILE_SIZE_BYTES) {
    throw new ValidationError("Uploaded file is empty or too small.");
  }

  if (buffer.byteLength > UPLOAD_CONSTRAINTS.MAX_FILE_SIZE_BYTES) {
    const maxMb = UPLOAD_CONSTRAINTS.MAX_FILE_SIZE_BYTES / (1024 * 1024);
    throw new ValidationError(`Uploaded image exceeds the ${maxMb} MB limit.`);
  }

  const detectedMimeType = detectImageMagicMime(buffer);
  if (!detectedMimeType) {
    throw new ValidationError(
      "Unsupported file format. Please upload a valid JPEG, PNG, or WebP image."
    );
  }

  if (
    declaredMimeType &&
    declaredMimeType.trim() !== "" &&
    declaredMimeType.toLowerCase() !== detectedMimeType
  ) {
    throw new ValidationError(
      `File content (${detectedMimeType}) does not match declared MIME type (${declaredMimeType}).`
    );
  }

  return {
    detectedMimeType,
    sizeBytes: buffer.byteLength,
    sha256Hash: sha256Hex(buffer),
  };
}
