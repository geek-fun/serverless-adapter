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
import { METHODS } from 'node:http';
import { decodeRawEvent, decodeTimerPayload } from '../common';
import { requestBody, InvalidBodyError } from '../common/body';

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

  protected requireEvent(rawEvent: ProviderEvent): Record<string, unknown> {
    const raw = this.parseEventPayload(rawEvent);
    if (!raw) throw new InvalidBodyError(400);
    return raw;
  }

  protected isHttpRoute(path: unknown, method: unknown): boolean {
    return (
      typeof path === 'string' &&
      path.startsWith('/') &&
      typeof method === 'string' &&
      METHODS.includes(method.toUpperCase())
    );
  }

  /**
   * Parse the `{Type: 'Timer', TriggerName, Time, Message}` envelope into the
   * normalized `TimerEvent`. This is Tencent SCF's documented time-trigger
   * shape, also accepted by legacy veFaaS integrations. Positive markers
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
    const headers = this.normalizeHeaders(event.headers);
    const body = this.parseBody(event, headers['content-type']);

    const request = new ServerlessRequest({
      method: event.httpMethod,
      path: event.path,
      headers,
      body,
      remoteAddress: '',
      url: url.format({
        pathname: event.path,
        ...(event.rawQueryString !== undefined
          ? { search: event.rawQueryString }
          : { query: event.queryParameters }),
      }),
      isBase64Encoded: event.isBase64Encoded,
    });

    return { request, isBase64Encoded: event.isBase64Encoded };
  }

  // These endpoints support one string per header and no binary response flag.
  protected textResponse(response: ServerlessResponse) {
    const { statusCode, headers, body, isBase64Encoded, multiValueHeaders } = response;
    const cookies = multiValueHeaders?.['set-cookie'];
    if (isBase64Encoded || (cookies && cookies.length > 1)) {
      return { statusCode: 501, headers: {}, body: 'Unsupported response representation' };
    }
    const singleHeaders: Record<string, string | string[] | undefined> = { ...headers };
    if (cookies?.length) singleHeaders['set-cookie'] = cookies[0];
    return { statusCode, headers: singleHeaders, body };
  }

  protected checkTextBody(raw: Record<string, unknown>): void {
    if (raw.isBase64Encoded || Buffer.isBuffer(raw.body)) throw new InvalidBodyError(415);
  }

  abstract formatResponse(response: ServerlessResponse): unknown;

  protected parseBody(event: ServerlessEvent, contentType?: string): Buffer | undefined {
    return requestBody(event, contentType);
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
