import { describe, expect, it } from "vitest";
import { readBodyWithCap } from "@/server/http/read-body-with-cap";

function streamFrom(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

const encoder = new TextEncoder();

describe("readBodyWithCap (streamed request-body size limit)", () => {
  it("returns the full text when the body fits the cap", async () => {
    const result = await readBodyWithCap(
      streamFrom([encoder.encode("hello "), encoder.encode("world")]),
      64
    );
    expect(result.ok).toBe(true);
    expect(result.text).toBe("hello world");
  });

  it("rejects the moment the cap is crossed, without buffering the rest", async () => {
    const big = new Uint8Array(1000).fill(65);
    const result = await readBodyWithCap(streamFrom([big, big, big]), 1500);
    expect(result.ok).toBe(false);
    expect(result.text).toBe("");
  });

  it("accepts a body exactly at the cap and rejects one byte over", async () => {
    const exact = encoder.encode("x".repeat(10));
    expect((await readBodyWithCap(streamFrom([exact]), 10)).ok).toBe(true);
    expect(
      (await readBodyWithCap(streamFrom([exact, encoder.encode("y")]), 10)).ok
    ).toBe(false);
  });

  it("treats a null stream (no body) as empty text", async () => {
    expect(await readBodyWithCap(null, 100)).toEqual({ ok: true, text: "" });
  });
});
