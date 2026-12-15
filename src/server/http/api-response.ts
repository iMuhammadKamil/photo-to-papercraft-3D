import "server-only";
import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { REQUEST_ID_HEADER } from "@/server/config/constants";
import { AppError, RateLimitError } from "@/server/http/errors";
import type { ApiErrorPayload, ApiMeta } from "@/shared/schemas/common.schema";

export interface ApiSuccessBody<T> {
  success: true;
  data: T;
  meta: ApiMeta;
}

export interface ApiErrorBody {
  success: false;
  error: ApiErrorPayload;
  meta: ApiMeta;
}

export function resolveRequestId(headers?: Headers): string {
  const incoming = headers?.get(REQUEST_ID_HEADER)?.trim();
  return incoming && incoming.length <= 128 ? incoming : crypto.randomUUID();
}

function buildMeta(requestId: string): ApiMeta {
  return {
    requestId,
    timestamp: new Date().toISOString(),
  };
}

export function apiSuccess<T>(
  data: T,
  options: {
    status?: number;
    requestId?: string;
    headers?: Record<string, string>;
  } = {}
): NextResponse<ApiSuccessBody<T>> {
  const requestId = options.requestId ?? crypto.randomUUID();
  return NextResponse.json(
    {
      success: true,
      data,
      meta: buildMeta(requestId),
    },
    {
      status: options.status ?? 200,
      headers: {
        "Cache-Control": "no-store",
        [REQUEST_ID_HEADER]: requestId,
        ...options.headers,
      },
    }
  );
}

export function apiErrorFromUnknown(
  err: unknown,
  options: {
    requestId?: string;
    headers?: Record<string, string>;
  } = {}
): NextResponse<ApiErrorBody> {
  const requestId = options.requestId ?? crypto.randomUUID();
  const extraHeaders: Record<string, string> = {
    "Cache-Control": "no-store",
    [REQUEST_ID_HEADER]: requestId,
    ...options.headers,
  };

  if (err instanceof AppError) {
    if (err instanceof RateLimitError) {
      extraHeaders["Retry-After"] = String(err.retryAfterSeconds);
    }
    return NextResponse.json(
      {
        success: false,
        error: {
          code: err.code,
          message: err.message,
          retryable: err.retryable,
          ...(err.details ? { details: err.details } : {}),
        },
        meta: buildMeta(requestId),
      },
      {
        status: err.statusCode,
        headers: extraHeaders,
      }
    );
  }

  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Request validation failed.",
          retryable: false,
          details: { fieldErrors: err.flatten().fieldErrors },
        },
        meta: buildMeta(requestId),
      },
      {
        status: 400,
        headers: extraHeaders,
      }
    );
  }

  // Never leak stack traces, database strings, or internal error messages to clients
  return NextResponse.json(
    {
      success: false,
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "An unexpected server error occurred.",
        retryable: true,
      },
      meta: buildMeta(requestId),
    },
    {
      status: 500,
      headers: extraHeaders,
    }
  );
}
