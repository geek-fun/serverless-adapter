import { BaseProvider } from './base';
import {
  TencentApiGatewayEvent,
  TencentScfContext,
  TencentScfResponse,
  ServerlessEvent,
  ServerlessResponse,
  ProviderContext,
  ProviderEvent,
  EventClassification,
  TimerEvent,
} from '../types';

/**
 * Discriminates the Function URL (函数 URL) event-function format from the legacy
 * API Gateway trigger format via negative exclusion: queryStringParameters and
 * requestContext are always present on legacy events and never on Function URL events.
 * `== null` tolerates tooling-injected `null` for absent fields.
 *
 * This is a *dialect* discriminator, not a "is this HTTP?" check: Function URL
 * events may omit `path`. Whether an invocation is an HTTP event at all is
 * decided by `classifyEvent` from positive markers (see below).
 */
const isFunctionUrlEvent = (raw: Record<string, unknown>): boolean =>
  raw.queryStringParameters == null && raw.requestContext == null;

export class TencentProvider extends BaseProvider {
  readonly name = 'tencent' as const;

  // The registry gives each invocation a fresh instance.
  private isFunctionUrlInvocation = false;

  /**
   * SCF time triggers deliver `{Type: 'Timer', TriggerName, Time, Message}` to the
   * same handler that serves Function URL / API Gateway requests.
   *
   * Only positive HTTP markers count here — `isFunctionUrlEvent` is a dialect
   * discriminator (negative exclusion) and would happily claim a timer event.
   * The timer marker lives in `normalizeTimerEvent` (single source of truth).
   */
  classifyEvent(rawEvent: ProviderEvent): EventClassification {
    const raw = this.parseEventPayload(rawEvent);
    if (!raw) {
      return { kind: 'unknown' };
    }

    const timer = this.normalizeTimerEvent(rawEvent);
    if (timer) {
      return timer.triggerName !== undefined
        ? { kind: 'timer', detail: timer.triggerName }
        : { kind: 'timer' };
    }

    if (this.isHttpRoute(isFunctionUrlEvent(raw) ? (raw.path ?? '/') : raw.path, raw.httpMethod)) {
      return { kind: 'http' };
    }

    return { kind: 'unknown' };
  }

  /**
   * SCF time trigger envelope: `{Type: 'Timer', TriggerName, Time, Message}`
   * (issue #23).
   */
  normalizeTimerEvent(rawEvent: ProviderEvent): TimerEvent | null {
    return this.normalizeTypeTimerEvent(rawEvent);
  }

  normalizeEvent(rawEvent: ProviderEvent): ServerlessEvent {
    const raw = this.requireEvent(rawEvent);

    if (isFunctionUrlEvent(raw)) {
      this.isFunctionUrlInvocation = true;
      this.checkTextBody(raw);
      return {
        path: (raw.path as string) ?? '/',
        httpMethod: raw.httpMethod as string,
        headers: (raw.headers as Record<string, string>) ?? {},
        queryParameters: (raw.queryString as Record<string, string>) ?? {},
        pathParameters: {},
        body: raw.body,
        isBase64Encoded: false,
      };
    }

    const tencentEvent = raw as unknown as TencentApiGatewayEvent;
    this.isFunctionUrlInvocation = false;
    return {
      path: tencentEvent.path,
      httpMethod: tencentEvent.httpMethod,
      headers: tencentEvent.headers || {},
      queryParameters: tencentEvent.queryStringParameters || {},
      pathParameters: tencentEvent.pathParameters || {},
      body: tencentEvent.body,
      isBase64Encoded: raw.isBase64Encoded === true,
    };
  }

  formatResponse(response: ServerlessResponse): TencentScfResponse {
    if (this.isFunctionUrlInvocation) {
      return this.textResponse(response);
    }

    return {
      isBase64Encoded: response.isBase64Encoded,
      statusCode: response.statusCode,
      headers: response.headers,
      body: response.body,
      multiValueHeaders: (response as Record<string, unknown>).multiValueHeaders as
        | { [key: string]: string[] }
        | undefined,
    };
  }

  detect(_rawEvent: ProviderEvent, rawContext: ProviderContext): boolean {
    const context = rawContext as TencentScfContext;
    return !!(context.tencentcloud_region || context.tencentcloud_appid || context.namespace);
  }
}
