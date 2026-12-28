import { STATUS_CODES } from 'node:http';
import { constructFramework } from './framework';
import { waitForStreamComplete, buildResponse } from './transport';
import { detectProvider, getProvider } from './providers';
import { invocationLog, InvocationStage } from './common';
import { InvalidBodyError } from './common/body';
import { UnsupportedEventError, eventKeysOf } from './errors';
import {
  CloudProvider,
  EventHandlers,
  EventHandlersWithHttp,
  FrameworkApp,
  ProviderEvent,
  ProviderContext,
  ServerlessHandler,
  ServerlessResponse,
} from './types';

export interface ServerlessAdapterOptions {
  provider?: CloudProvider;
  /**
   * Non-HTTP trigger handlers (issue #23) — the sibling of `provider`: one
   * deployment targets one cloud, so handlers are keyed by event kind, never by
   * provider. Omit to keep the HTTP-only behaviour.
   *
   * A handler's return value is passed through to the platform verbatim —
   * non-HTTP invocations have no HTTP response contract, so results are never
   * wrapped into a fake `statusCode`/`body`. An error thrown inside a handler
   * propagates, failing the invocation.
   */
  events?: EventHandlers;
  /**
   * What to do with a non-HTTP invocation that has no matching `events` handler
   * (a timer trigger with no `events.timer`, a queue event with no
   * `events.nonHttp`). Answering it with the web framework silently reports
   * success for work that never happened (issue #22).
   *
   * - `'error'` (default): throw an `UnsupportedEventError`, so FC / SCF / Lambda
   *   record a failed invocation — visible in logs and alerts, and retried by the
   *   platform's own retry policy.
   * - `'ignore'`: do not enforce the classification — an invocation without a
   *   matching handler is dispatched to the framework anyway, i.e. the historical
   *   permissive behaviour. Deprecation escape hatch; prefer handling non-HTTP
   *   triggers in your own entrypoint. Explicit `events` handlers still win.
   */
  onUnhandledEvent?: 'error' | 'ignore';
}

/**
 * The symmetric entrypoint form for multi-trigger functions: the HTTP app is
 * declared inside `events`, next to the other handlers.
 *
 * `serverlessAdapter({ provider: 'aws', events: { http: app, timer: runJob } })`
 */
export interface ServerlessAdapterEventOptions {
  provider?: CloudProvider;
  /** Must include the HTTP app; `timer` / `nonHttp` are optional. */
  events: EventHandlersWithHttp;
  onUnhandledEvent?: 'error' | 'ignore';
}

/**
 * An Express app is a function, Koa exposes `.callback`, Hono exposes `.fetch` —
 * an options object has none of those, which makes the first argument of
 * `serverlessAdapter` unambiguous to discriminate.
 */
const isFrameworkApp = (candidate: unknown): candidate is FrameworkApp => {
  if (typeof candidate === 'function') {
    return true;
  }

  if (candidate === null || typeof candidate !== 'object') {
    return false;
  }

  const app = candidate as { fetch?: unknown; callback?: unknown };
  return typeof app.fetch === 'function' || typeof app.callback === 'function';
};

const isEventOptions = (
  candidate: unknown,
): candidate is ServerlessAdapterEventOptions & { events: Partial<EventHandlersWithHttp> } => {
  return (
    !isFrameworkApp(candidate) &&
    candidate !== null &&
    typeof candidate === 'object' &&
    'events' in (candidate as Record<string, unknown>)
  );
};

/** An options object (as opposed to a framework app) — `{ provider, … }`. */
const isPlainOptionsObject = (candidate: unknown): candidate is Record<string, unknown> =>
  candidate !== null && typeof candidate === 'object' && !isFrameworkApp(candidate);

/**
 * HTTP-only apps keep the HTTP envelope as their result; as soon as `events`
 * handlers are configured the invocation may be a timer / queue event, whose
 * result is whatever that handler returned (see `ServerlessHandler<Result>`).
 */
function serverlessAdapter(
  app: FrameworkApp,
  options?: ServerlessAdapterOptions & { events?: undefined },
): ServerlessHandler;
function serverlessAdapter(
  app: FrameworkApp,
  options: ServerlessAdapterOptions,
): ServerlessHandler<unknown>;
function serverlessAdapter(options: ServerlessAdapterEventOptions): ServerlessHandler<unknown>;
function serverlessAdapter(
  appOrOptions: FrameworkApp | ServerlessAdapterEventOptions,
  options?: ServerlessAdapterOptions,
): ServerlessHandler<unknown> {
  let app: FrameworkApp;
  let adapterOptions: ServerlessAdapterOptions;

  if (isFrameworkApp(appOrOptions)) {
    app = appOrOptions;
    adapterOptions = options ?? {};

    if (adapterOptions.events && 'http' in adapterOptions.events) {
      throw new Error(
        'serverlessAdapter received both a positional app and events.http. ' +
          'Pass the app positionally with { events: { timer, nonHttp } }, or use the ' +
          'symmetric form serverlessAdapter({ provider, events: { http, timer } }).',
      );
    }
  } else if (isEventOptions(appOrOptions) && isFrameworkApp(appOrOptions.events?.http)) {
    if (options !== undefined) {
      throw new Error(
        'serverlessAdapter received the symmetric options object together with a second ' +
          'argument. Pass provider / onUnhandledEvent inside that object: ' +
          'serverlessAdapter({ provider, events: { http, timer } }).',
      );
    }

    app = appOrOptions.events.http as FrameworkApp;
    adapterOptions = appOrOptions;
  } else if (isPlainOptionsObject(appOrOptions)) {
    throw new Error(
      'serverlessAdapter received an options object without a web framework app in events.http. ' +
        'The symmetric form requires one — serverlessAdapter({ provider, events: { http, timer } }) — ' +
        'while an HTTP-only app uses the positional form serverlessAdapter(app, { provider }).',
    );
  } else {
    throw new Error(
      'serverlessAdapter expected a web framework app (Express, Koa or Hono) as first ' +
        'argument, or an options object whose events.http is such an app.',
    );
  }

  const events = adapterOptions.events;
  const serverlessFramework = constructFramework(app);

  return async (event: ProviderEvent, context: ProviderContext): Promise<unknown> => {
    const log = invocationLog(context);

    const provider = adapterOptions.provider
      ? getProvider(adapterOptions.provider)
      : detectProvider(event, context);

    if (!provider) {
      log(undefined, undefined, 'detection');
      throw new Error('Unable to detect cloud provider. Please specify provider option.');
    }

    // Classification runs BEFORE the try/catch below on purpose: that catch turns
    // errors into a 500 *response*, which a non-HTTP invocation would happily
    // report as a success. An unhandled invocation has to throw to be visible.
    const classification = provider.classifyEvent?.(event) ?? { kind: 'http' as const };

    const { kind } = classification;
    if (kind !== 'http') {
      try {
        if (kind === 'timer' && events?.timer) {
          const input = provider.normalizeTimerEvent?.(event) ?? {
            provider: provider.name,
            raw: event,
          };
          const result = await events.timer(input, context);
          log(provider.name, kind);
          return result;
        }
        if (kind === 'unknown' && events?.nonHttp) {
          const result = await events.nonHttp(event, context);
          log(provider.name, kind);
          return result;
        }
      } catch (error) {
        log(provider.name, kind, 'application');
        // Non-HTTP failures must remain failures for the platform retry policy.
        throw error;
      }

      if (adapterOptions.onUnhandledEvent !== 'ignore') {
        log(provider.name, kind, 'classification');
        throw new UnsupportedEventError({
          provider: provider.name,
          kind,
          detail: classification.detail,
          eventKeys: eventKeysOf(event),
        });
      }
    }

    let stage: InvocationStage = 'normalization';
    try {
      const normalizedEvent = await provider.normalizeEvent(event);
      const { request } = provider.createRequest(normalizedEvent);

      stage = 'application';
      const response = await serverlessFramework(request);
      await waitForStreamComplete(response);

      stage = 'response';
      const built = buildResponse({ request, response });
      const result = provider.formatResponse(built);
      const status = (result as ServerlessResponse | null)?.statusCode;
      const statusCode = typeof status === 'number' ? status : built.statusCode;
      const category = statusCode === built.statusCode ? 'application' : 'response';
      log(provider.name, kind, statusCode >= 400 ? category : undefined, statusCode);
      return result;
    } catch (error) {
      const statusCode = error instanceof InvalidBodyError ? error.status : 500;
      log(provider.name, kind, stage, statusCode);
      // Use the same response dialect on failure. A Function URL rejects even
      // isBase64Encoded: false, which would hide the original error behind a 501.
      return provider.formatResponse({
        statusCode,
        body: STATUS_CODES[statusCode]!,
        headers: {},
        isBase64Encoded: false,
      });
    }
  };
}

export default serverlessAdapter;

export { isTimerEvent, normalizeTimerEvent } from './timer';
export * from './types';
export * from './providers';
export * from './errors';
