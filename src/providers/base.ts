import {
  ServerlessEvent,
  ServerlessResponse,
  ProviderContext,
  ProviderEvent,
  CloudProvider,
  EventClassification,
  TimerEvent,
} from '../types';
import ServerlessRequest from '../serverlessRequest';
import url from 'node:url';
import { debug, decodeRawEvent, decodeTimerPayload } from '../common';

export interface ProviderNormalizeResult {
  request: ServerlessRequest;
  isBase64Encoded: boolean;
}

export interface ServerlessProvider {
  readonly name: CloudProvider;
  // Async allowed for providers whose event body must be read from a stream (e.g. Cloudflare Request)
  normalizeEvent(rawEvent: ProviderEvent): ServerlessEvent | Promise<ServerlessEvent>;
  createRequest(event: ServerlessEvent): ProviderNormalizeResult;
  formatResponse(response: ServerlessResponse): unknown;
  detect(rawEvent: ProviderEvent, rawContext: ProviderContext): boolean;
  /**
   * Classify a raw invocation before it is normalized, so that non-HTTP
   * invocations are never coerced into a request for the web framework.
   *
   * Optional: providers registered outside this package that do not implement it
   * keep the historical permissive behaviour.
   */
  classifyEvent?(rawEvent: ProviderEvent): EventClassification;
  /**
   * Parse a positively identified timer invocation into the normalized
   * `TimerEvent` envelope (issue #23). Returns `null` for anything the provider
   * does not positively recognize as its timer envelope.
   *
   * Optional: providers without a timer concept (Cloudflare) do not implement it.
   */
  normalizeTimerEvent?(rawEvent: ProviderEvent): TimerEvent | null;
}

export abstract class BaseProvider implements ServerlessProvider {
  abstract readonly name: CloudProvider;

  abstract normalizeEvent(rawEvent: ProviderEvent): ServerlessEvent | Promise<ServerlessEvent>;

  abstract detect(rawEvent: ProviderEvent, rawContext: ProviderContext): boolean;

  /**
   * Parse a raw invocation into a plain object: Buffer and JSON string events are
   * parsed, already-parsed objects are returned as-is, and anything unparseable
   * yields `undefined` (the caller turns that into an `unknown` classification).
   */
  protected parseEventPayload(rawEvent: ProviderEvent): Record<string, unknown> | undefined {
    const parsed = decodeRawEvent(rawEvent);

    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }

    return undefined;
  }

  /**
   * Positive HTTP markers shared by the API-Gateway style providers. A scheduled
   * or queue event carries none of these fields, so it is never mistaken for an
   * HTTP request.
   *
   * `method` is deliberately NOT a marker: it is generic enough to appear in
   * business payloads (a queue message like `{method: 'process'}` would be
   * silently dispatched into the app — exactly bug #22). Providers whose HTTP
   * dialect really only has `method` (veFaaS) pair it with `path` in their own
   * classifyEvent instead.
   */
  protected looksLikeHttpEvent(raw: Record<string, unknown>): boolean {
    return (
      typeof raw.path === 'string' ||
      typeof raw.rawPath === 'string' ||
      typeof raw.httpMethod === 'string'
    );
  }

  /**
   * Parse the `{Type: 'Timer', TriggerName, Time, Message}` envelope into the
   * normalized `TimerEvent`. This is Tencent SCF's documented time-trigger
   * shape; si also assumes it for veFaaS timers (issue #23). Positive markers
   * only: anything without `Type: 'Timer'` yields `null`.
   */
  protected normalizeTypeTimerEvent(rawEvent: ProviderEvent): TimerEvent | null {
    const raw = this.parseEventPayload(rawEvent);
    if (!raw || raw.Type !== 'Timer') {
      return null;
    }

    return {
      provider: this.name,
      ...(typeof raw.TriggerName === 'string' ? { triggerName: raw.TriggerName } : {}),
      ...(typeof raw.Time === 'string' ? { triggerTime: raw.Time } : {}),
      ...(raw.Message !== undefined ? { payload: decodeTimerPayload(raw.Message) } : {}),
      raw: rawEvent,
    };
  }

  createRequest(event: ServerlessEvent): ProviderNormalizeResult {
    debug(`${this.name}Provider createRequest: ${JSON.stringify({ event })}`);
    const body = this.parseBody(event);
    const headers = this.normalizeHeaders(event.headers);

    const request = new ServerlessRequest({
      method: event.httpMethod,
      path: event.path,
      headers,
      body,
      remoteAddress: '',
      url: url.format({
        pathname: event.path,
        query: event.queryParameters,
      }),
      isBase64Encoded: event.isBase64Encoded,
    });

    return { request, isBase64Encoded: event.isBase64Encoded };
  }

  abstract formatResponse(response: ServerlessResponse): unknown;

  protected parseBody(event: ServerlessEvent): Buffer | undefined {
    if (!event.body) {
      return undefined;
    }

    if (Buffer.isBuffer(event.body)) {
      return event.body;
    }

    const type = typeof event.body;

    if (type === 'string') {
      return Buffer.from(event.body as string, event.isBase64Encoded ? 'base64' : 'utf8');
    }

    if (type === 'object') {
      const contentType = this.normalizeHeaders(event.headers)['content-type'] ?? '';
      const [mediaType, ...parameters] = contentType.split(';');
      if (mediaType.trim().toLowerCase() === 'application/x-www-form-urlencoded') {
        return this.encodeFormBody(event.body as object, parameters);
      }
      return Buffer.from(JSON.stringify(event.body));
    }

    throw new Error(`Unexpected event.body type: ${typeof event.body}`);
  }

  private encodeFormBody(body: object, parameters: string[]): Buffer {
    for (const parameter of parameters) {
      const match = /^\s*charset\s*=\s*(.*?)\s*$/i.exec(parameter);
      if (match && !['utf-8', 'utf8'].includes(match[1].replace(/^"(.*)"$/, '$1').toLowerCase())) {
        throw new Error('Unsupported charset for reconstructed form body');
      }
    }

    const prototype = Object.getPrototypeOf(body);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error('Form body must be a plain object');
    }

    const form = new URLSearchParams();
    for (const [key, value] of Object.entries(body)) {
      const values = Array.isArray(value) ? value : [value];
      if (values.length === 0) {
        throw new Error('Form body cannot represent an empty array');
      }
      for (const item of values) {
        if (item === null) {
          form.append(key, '');
        } else if (
          typeof item === 'string' ||
          typeof item === 'boolean' ||
          (typeof item === 'number' && Number.isFinite(item))
        ) {
          form.append(key, String(item));
        } else {
          throw new Error('Form body values must be scalar or arrays of scalars');
        }
      }
    }
    return Buffer.from(form.toString(), 'utf8');
  }

  protected normalizeHeaders(headers: Record<string, string> | null): Record<string, string> {
    if (!headers) {
      return {};
    }

    return Object.keys(headers).reduce(
      (acc, key) => {
        acc[key.toLowerCase()] = headers[key];
        return acc;
      },
      {} as Record<string, string>,
    );
  }
}
