import { describe, expect, it } from "vitest";
import { buildCspPolicy, resolveCspHeaders } from "@/server/security/csp";

describe("Staged Content Security Policy", () => {
  it("defaults to report-only mode so nothing can break", () => {
    const headers = resolveCspHeaders({ production: true });
    const keys = Object.keys(headers);
    expect(keys).toContain("Content-Security-Policy-Report-Only");
    expect(keys).not.toContain("Content-Security-Policy");
  });

  it("switches to the enforcing header only when CSP_ENFORCE is set", () => {
    const enforced = resolveCspHeaders({ production: true, cspEnforce: "true" });
    expect(enforced["Content-Security-Policy"]).toBeTruthy();
    expect(enforced["Content-Security-Policy-Report-Only"]).toBeUndefined();
  });

  it("keeps Next.js, Three.js and integrations working (script/style/img/connect sources)", () => {
    const policy = buildCspPolicy({ production: true, allowEval: false });
    expect(policy).toContain("script-src 'self' 'unsafe-inline'");
    expect(policy).toContain("style-src 'self' 'unsafe-inline'");
    expect(policy).toContain("img-src 'self' data: blob: https:");
    expect(policy).toContain("connect-src 'self' https:");
    expect(policy).toContain("worker-src 'self' blob:");
    expect(policy).toContain("frame-src 'self' blob:");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("base-uri 'self'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).toContain("frame-ancestors 'self'");
  });

  it("allows eval only outside production (dev toolchains) and hardens production", () => {
    const dev = buildCspPolicy({ production: false, allowEval: true });
    expect(dev).toContain("'unsafe-eval'");

    const prod = buildCspPolicy({ production: true, allowEval: false });
    expect(prod).not.toContain("'unsafe-eval'");
    expect(prod).toContain("upgrade-insecure-requests");
  });

  it("ends directives with a trailing semicolon and contains no newlines", () => {
    const policy = buildCspPolicy({ production: true, allowEval: false });
    expect(policy.endsWith(";")).toBe(true);
    expect(policy).not.toMatch(/\n/);
  });
});
