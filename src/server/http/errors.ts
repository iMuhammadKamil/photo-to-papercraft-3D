import "server-only";
import { STORAGE_FULL_MESSAGE } from "@/server/config/constants";

export interface AppErrorOptions {
  code: string;
  statusCode: number;
  message: string;
  retryable?: boolean;
  details?: Record<string, unknown>;
}

export class AppError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly retryable: boolean;
  public readonly details?: Record<string, unknown>;

  constructor(options: AppErrorOptions) {
    super(options.message);
    this.name = new.target.name;
    this.code = options.code;
    this.statusCode = options.statusCode;
    this.retryable = options.retryable ?? false;
    this.details = options.details;
  }
}

export class ValidationError extends AppError {
  constructor(
    message = "Invalid request data.",
    details?: Record<string, unknown>
  ) {
    super({
      code: "VALIDATION_ERROR",
      statusCode: 400,
      message,
      retryable: false,
      details,
    });
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication is required to access this resource.") {
    super({
      code: "UNAUTHORIZED",
      statusCode: 401,
      message,
      retryable: false,
    });
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "You do not have permission to perform this action.") {
    super({
      code: "FORBIDDEN",
      statusCode: 403,
      message,
      retryable: false,
    });
  }
}

export class NotFoundError extends AppError {
  constructor(message = "The requested resource could not be found.") {
    super({
      code: "NOT_FOUND",
      statusCode: 404,
      message,
      retryable: false,
    });
  }
}

export class StorageFullError extends AppError {
  constructor(message = STORAGE_FULL_MESSAGE) {
    super({
      code: "STORAGE_FULL",
      statusCode: 409,
      message,
      retryable: false,
    });
  }
}

export class UnsupportedImageError extends AppError {
  constructor(
    message = "This image cannot be converted into a usable 3D papercraft model."
  ) {
    super({
      code: "UNSUPPORTED_IMAGE",
      statusCode: 422,
      message,
      retryable: false,
    });
  }
}

export class QuotaExceededError extends AppError {
  constructor(message = "You have reached your current generation limit.") {
    super({
      code: "QUOTA_EXCEEDED",
      statusCode: 429,
      message,
      retryable: false,
    });
  }
}

export class RateLimitError extends AppError {
  public readonly retryAfterSeconds: number;

  constructor(
    retryAfterSeconds: number,
    message = "Too many requests. Please wait a moment and try again."
  ) {
    super({
      code: "RATE_LIMITED",
      statusCode: 429,
      message,
      retryable: true,
      details: { retryAfterSeconds },
    });
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(
    message = "The service is temporarily unavailable. Please try again shortly.",
    retryable = true
  ) {
    super({
      code: "SERVICE_UNAVAILABLE",
      statusCode: 503,
      message,
      retryable,
    });
  }
}

export class ConflictError extends AppError {
  constructor(message = "The resource already exists.", details?: Record<string, unknown>) {
    super({
      code: "CONFLICT",
      statusCode: 409,
      message,
      retryable: false,
      details,
    });
  }
}

export class InvalidCredentialsError extends AppError {
  constructor(message = "Invalid email or password.") {
    super({
      code: "INVALID_CREDENTIALS",
      statusCode: 401,
      message,
      retryable: false,
    });
  }
}
