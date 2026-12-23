import "server-only";

export interface ReadBodyWithCapResult {
  ok: boolean;
  text: string;
}

/**
 * Reads a request body stream while enforcing a hard byte cap.
 * The moment the accumulated size exceeds the cap the stream is cancelled
 * and { ok: false } is returned — the body is never fully buffered, so the
 * size limit holds even when no Content-Length header is present.
 */
export async function readBodyWithCap(
  stream: ReadableStream<Uint8Array> | null,
  capBytes: number
): Promise<ReadBodyWithCapResult> {
  if (!stream) {
    return { ok: true, text: "" };
  }

  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let text = "";

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > capBytes) {
        await reader.cancel();
        return { ok: false, text: "" };
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return { ok: true, text };
  } catch {
    return { ok: false, text: "" };
  } finally {
    reader.releaseLock();
  }
}
