import { BaseProvider } from './base';
import {
  AliyunApiGatewayContext,
  ServerlessEvent,
  ServerlessResponse,
  ProviderContext,
  ProviderEvent,
  AliyunResponse,
  EventClassification,
  TimerEvent,
} from '../types';
import { decodeTimerPayload } from '../common';

// FC3 built-in HTTP uses the encoded rawPath. requestContext.http.path is decoded.
const route = (raw: Record<string, unknown>) => {
  const context = raw.requestContext as { http?: { method?: unknown } } | undefined;
  return raw.rawPath !== undefined
    ? { path: raw.rawPath, method: context?.http?.method }
    : { path: raw.path, method: raw.httpMethod };
};

export class AliyunProvider extends BaseProvider {
  readonly name = 'aliyun' as const;

  /**
   * Function Compute delivers every trigger type to the same handler as a
   * different event shape, so the shape is the only thing telling an API Gateway
   * request apart from a time trigger (a `{triggerTime, triggerName, payload}`
   * event — the docs list it under "Time triggers").
   *
   * The timer markers live in `normalizeTimerEvent` (single source of truth);
   * this only turns them into a classification.
   *
   * @see https://www.alibabacloud.com/help/en/functioncompute/formats-of-event-for-different-triggers-1
   */
  classifyEvent(rawEvent: ProviderEvent): EventClassification {
    const raw = this.parseEventPayload(rawEvent);
    if (!raw) {
      return { kind: 'unknown' };
    }

    const { path, method } = route(raw);
    if (this.isHttpRoute(path, method)) {
      return { kind: 'http' };
    }

    const timer = this.normalizeTimerEvent(rawEvent);
    return timer ? { kind: 'timer', detail: timer.triggerName } : { kind: 'unknown' };
  }

  /**
   * FC3 time trigger envelope: `{triggerTime, triggerName, payload}` (delivered
   * as a Buffer, but plain objects are accepted as well). Positive markers only:
   * an HTTP-shaped event is never claimed as a timer (issue #23).
   */
  normalizeTimerEvent(rawEvent: ProviderEvent): (TimerEvent & { triggerName: string }) | null {
    const raw = this.parseEventPayload(rawEvent);
    if (
      !raw ||
      raw.path != null ||
      raw.rawPath != null ||
      raw.httpMethod != null ||
      typeof raw.triggerName !== 'string'
    ) {
      return null;
    }

    return {
      provider: this.name,
      triggerName: raw.triggerName,
      ...(typeof raw.triggerTime === 'string' ? { triggerTime: raw.triggerTime } : {}),
      ...(raw.payload !== undefined ? { payload: decodeTimerPayload(raw.payload) } : {}),
      raw: rawEvent,
    };
  }

  normalizeEvent(rawEvent: ProviderEvent): ServerlessEvent {
    const raw = this.requireEvent(rawEvent);
    const { path, method } = route(raw);
    return {
      path: (path as string) || '/',
      httpMethod: (method as string) || 'GET',
      ...(typeof raw.rawQueryString === 'string' ? { rawQueryString: raw.rawQueryString } : {}),
      headers: (raw.headers as Record<string, string>) || {},
      queryParameters: (raw.queryParameters as Record<string, string>) || {},
      pathParameters: (raw.pathParameters as Record<string, string>) || {},
      body: raw.body,
      isBase64Encoded: (raw.isBase64Encoded as boolean) || false,
    };
  }

  formatResponse(response: ServerlessResponse): AliyunResponse {
    return {
      statusCode: response.statusCode,
      body: response.body,
      headers: response.headers,
      isBase64Encoded: response.isBase64Encoded,
      multiValueHeaders: (response as Record<string, unknown>).multiValueHeaders as
        | { [key: string]: string[] }
        | undefined,
    };
  }

  detect(rawEvent: ProviderEvent, rawContext: ProviderContext): boolean {
    const context = rawContext as AliyunApiGatewayContext;

    if (context.service?.name || context.tracing || context.logger) {
      return true;
    }

    if (context.credentials && context.function?.memory !== undefined) {
      return true;
    }

    if (!context.requestId) return false;
    const raw = this.parseEventPayload(rawEvent);
    return !!(
      raw &&
      raw.version === 'v1' &&
      raw.rawPath &&
      this.isHttpRoute(raw.rawPath, route(raw).method)
    );
  }
}
