import "server-only";
import { isEligibleTransientProviderFailure } from "@/server/jobs/contracts";
import {
  recordProviderHealth,
  type ResolvedAiProvider,
} from "@/server/ai/provider-registry";

/**
 * Provider failover gateway (Master Plan §4.2 & §13):
 * - Walks the resolved provider chain: primary first, then backups.
 * - ONLY transient upstream failures (network error, 408, 429, 5xx) trigger
 *   failover to the next provider.
 * - Non-transient failures (400/401/402/403/404/422) abort immediately — bad
 *   credentials, billing, or unsupported input must never burn backup quota.
 * - Every attempt (success or failure) is reported through `onAttempt` so the
 *   caller can persist §16.3 `ProviderUsageLedger` entries.
 */

export interface ProviderAttemptUsage {
  providerName: string;
  providerConfigId: string;
  isBackupFailover: boolean;
  httpStatus: number | null;
  succeeded: boolean;
  unitsConsumed?: number | null;
}

export class ProviderPermanentError extends Error {
  public readonly httpStatus: number | null;
  public readonly errorCode: string;

  constructor(options: { message: string; httpStatus?: number | null; errorCode?: string }) {
    super(options.message);
    this.name = "ProviderPermanentError";
    this.httpStatus = options.httpStatus ?? null;
    this.errorCode = options.errorCode ?? "PROVIDER_PERMANENT_ERROR";
  }
}

export class ProviderTransientError extends Error {
  public readonly httpStatus: number | null;

  constructor(message: string, httpStatus?: number | null) {
    super(message);
    this.name = "ProviderTransientError";
    this.httpStatus = httpStatus ?? null;
  }
}

export interface FailoverOutcome<T> {
  value: T;
  provider: ResolvedAiProvider;
  attempts: ProviderAttemptUsage[];
}

interface FailoverOptions<T> {
  providers: ResolvedAiProvider[];
  /** Runs one attempt against the given provider. Throws Provider*Error. */
  execute: (provider: ResolvedAiProvider) => Promise<T>;
  /** Converts a provider value into usage counters (tokens/credits). */
  toUsage?: (value: T) => { unitsConsumed?: number | null } | undefined;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  onAttempt?: (usage: ProviderAttemptUsage) => Promise<void> | void;
}

export function classifyHttpFailure(httpStatus: number): "transient" | "permanent" {
  return isEligibleTransientProviderFailure(httpStatus) ? "transient" : "permanent";
}

export function withTimeoutSignal(timeoutMs: number): {
  signal: AbortSignal;
  clear: () => void;
  timedOut: () => boolean;
} {
  const controller = new AbortController();
  let fired = false;
  const timer = setTimeout(() => {
    fired = true;
    controller.abort();
  }, timeoutMs);
  return {
    signal: controller.signal,
    clear: () => clearTimeout(timer),
    timedOut: () => fired,
  };
}

export async function runWithProviderFailover<T>(
  options: FailoverOptions<T>
): Promise<FailoverOutcome<T>> {
  const attempts: ProviderAttemptUsage[] = [];
  let lastTransientError: ProviderTransientError | undefined;

  for (const provider of options.providers) {
    const attemptUsage: ProviderAttemptUsage = {
      providerName: provider.providerKey,
      providerConfigId: provider.configId,
      isBackupFailover: provider.isBackup,
      httpStatus: null,
      succeeded: false,
    };

    try {
      const value = await options.execute(provider);
      attemptUsage.succeeded = true;
      const usage = options.toUsage?.(value);
      if (usage && usage.unitsConsumed != null) {
        attemptUsage.unitsConsumed = usage.unitsConsumed;
      }
      attempts.push(attemptUsage);
      await options.onAttempt?.(attemptUsage);
      // Telemetry is best-effort: a slow or unreachable database must never
      // delay or break the failover path (§4.2 outcomes depend only on the
      // provider attempts themselves).
      void recordProviderHealth(provider.configId, "healthy").catch(
        () => undefined
      );
      return { value, provider, attempts };
    } catch (err) {
      if (err instanceof ProviderPermanentError) {
        attemptUsage.httpStatus = err.httpStatus;
        attempts.push(attemptUsage);
        await options.onAttempt?.(attemptUsage);
        void recordProviderHealth(provider.configId, "degraded").catch(
          () => undefined
        );
        // §4.2: never switch providers or retry on auth/billing/input errors.
        throw err;
      }

      if (err instanceof ProviderTransientError) {
        attemptUsage.httpStatus = err.httpStatus;
        lastTransientError = err;
      } else {
        lastTransientError =
          lastTransientError ??
          new ProviderTransientError(
            err instanceof Error ? err.message : "Unknown provider error"
          );
      }
      attempts.push(attemptUsage);
      await options.onAttempt?.(attemptUsage);
      void recordProviderHealth(provider.configId, "unreachable").catch(
        () => undefined
      );
      // Try the next provider in the chain.
    }
  }

  throw (
    lastTransientError ??
    new ProviderTransientError("All configured AI providers failed.")
  );
}
