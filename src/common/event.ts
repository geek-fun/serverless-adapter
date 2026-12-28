import { isUtf8 } from 'node:buffer';

// Older Node runtimes lack buffer.isUtf8. Avoid replacing malformed bytes in
// a signed request or returning a corrupt body on a text-only transport.
export const validUtf8 = (bytes: Buffer): boolean =>
  typeof isUtf8 === 'function' ? isUtf8(bytes) : Buffer.from(bytes.toString()).equals(bytes);

/**
 * Decode a raw invocation for inspection: Buffer / JSON-string events are
 * parsed, anything else is passed through untouched. An undecodable Buffer or
 * string yields `undefined` (passing the Buffer through would expose byte
 * indices as "keys"), so callers decide what "not an object" means for them
 * (`parseEventPayload` → undefined / `eventKeysOf` → no keys).
 */
export const decodeRawEvent = (event: unknown): unknown => {
  if (Buffer.isBuffer(event) || typeof event === 'string') {
    try {
      if (typeof event === 'string') return JSON.parse(event);
      return validUtf8(event) ? JSON.parse(event.toString()) : undefined;
    } catch {
      return undefined;
    }
  }

  return event;
};

/**
 * Normalize a timer payload for the `TimerEvent` envelope (issue #23):
 * JSON-parsed when parseable, otherwise the raw string. Buffers are decoded
 * first — Aliyun FC3 delivers the timer payload as a Buffer in practice.
 * Non-string payloads (objects, numbers) pass through untouched.
 */
export const decodeTimerPayload = (payload: unknown): unknown => {
  if (Buffer.isBuffer(payload)) {
    const text = payload.toString();
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  if (typeof payload === 'string') {
    try {
      return JSON.parse(payload);
    } catch {
      return payload;
    }
  }

  return payload;
};
