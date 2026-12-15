import "server-only";
import type { NextRequest } from "next/server";
import { REQUEST_ID_HEADER } from "@/server/config/constants";
import {
  apiErrorFromUnknown,
  resolveRequestId,
} from "@/server/http/api-response";

export interface ApiRequestContext<TParams = Record<string, string>> {
  requestId: string;
  params: TParams;
}

type RouteHandlerFn<TParams> = (
  request: NextRequest,
  context: ApiRequestContext<TParams>
) => Promise<Response> | Response;

/**
 * Wraps a Next.js 16 App Router Route Handler with correlation ID tracking
 * and standardized AppError / ZodError / 500 JSON formatting.
 */
export function withApiHandler<
  TParams extends Record<string, string> = Record<string, string>,
>(handler: RouteHandlerFn<TParams>) {
  return async (
    request: NextRequest,
    nextCtx?: { params?: Promise<TParams> | TParams }
  ): Promise<Response> => {
    const requestId = resolveRequestId(request.headers);
    try {
      const resolvedParams = nextCtx?.params
        ? await nextCtx.params
        : ({} as TParams);
      const response = await handler(request, {
        requestId,
        params: resolvedParams,
      });
      if (!response.headers.has(REQUEST_ID_HEADER)) {
        response.headers.set(REQUEST_ID_HEADER, requestId);
      }
      return response;
    } catch (err) {
      return apiErrorFromUnknown(err, { requestId });
    }
  };
}
