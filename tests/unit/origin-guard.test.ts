import { describe, expect, it } from "vitest";
import {
  isAllowedMutationOrigin,
  isMutatingMethod,
} from "@/server/security/origin";

describe("Same-origin mutation guard (origin.ts)", () => {
  const base = {
    requestHost: "localhost:3000",
    appUrl: "http://localhost:3000",
    nextPublicAppUrl: "http://localhost:3000",
  };

  it("classifies safe and mutating methods", () => {
    expect(isMutatingMethod("GET")).toBe(false);
    expect(isMutatingMethod("HEAD")).toBe(false);
    expect(isMutatingMethod("OPTIONS")).toBe(false);
    expect(isMutatingMethod("POST")).toBe(true);
    expect(isMutatingMethod("PUT")).toBe(true);
    expect(isMutatingMethod("PATCH")).toBe(true);
    expect(isMutatingMethod("DELETE")).toBe(true);
  });

  it("allows mutating requests without an Origin header (non-browser clients)", () => {
    expect(
      isAllowedMutationOrigin({
        method: "POST",
        originHeader: null,
        ...base,
      })
    ).toBe(true);
  });

  it("allows same-origin POST matching the request host", () => {
    expect(
      isAllowedMutationOrigin({
        method: "POST",
        originHeader: "http://localhost:3000",
        ...base,
      })
    ).toBe(true);
  });

  it("allows origin matching APP_URL even when request host differs (proxy/CDN)", () => {
    expect(
      isAllowedMutationOrigin({
        method: "POST",
        originHeader: "https://studio.example.com",
        requestHost: "internal-origin:8080",
        appUrl: "https://studio.example.com",
        nextPublicAppUrl: "https://studio.example.com",
      })
    ).toBe(true);
  });

  it("blocks cross-origin POST (CSRF/login-CSRF)", () => {
    expect(
      isAllowedMutationOrigin({
        method: "POST",
        originHeader: "https://evil.example",
        ...base,
      })
    ).toBe(false);
  });

  it("blocks a malformed Origin header", () => {
    expect(
      isAllowedMutationOrigin({
        method: "POST",
        originHeader: "not a url \u0000",
        ...base,
      })
    ).toBe(false);
  });

  it("blocks cross-origin DELETE even with valid session-less context", () => {
    expect(
      isAllowedMutationOrigin({
        method: "DELETE",
        originHeader: "https://evil.example",
        ...base,
      })
    ).toBe(false);
  });

  it("never blocks GET regardless of origin", () => {
    expect(
      isAllowedMutationOrigin({
        method: "GET",
        originHeader: "https://evil.example",
        ...base,
      })
    ).toBe(true);
  });

  it("blocks POST when no trusted host can be established", () => {
    expect(
      isAllowedMutationOrigin({
        method: "POST",
        originHeader: "http://localhost:3000",
        requestHost: null,
        appUrl: null,
        nextPublicAppUrl: null,
      })
    ).toBe(false);
  });

  it("matches host case-insensitively", () => {
    expect(
      isAllowedMutationOrigin({
        method: "POST",
        originHeader: "http://LOCALHOST:3000",
        ...base,
      })
    ).toBe(true);
  });
});
