import { EventKind } from './types';
import { decodeRawEvent } from './common';

/** Invocation kinds this adapter cannot answer — see issue #22. */
export type UnsupportedEventKind = Exclude<EventKind, 'http'>;

export interface UnsupportedEventErrorOptions {
  provider: string;
  kind: UnsupportedEventKind;
  /** Provider-specific hint, e.g. the timer trigger name. */
  detail?: string;
  /** Top-level keys of the raw event — enough to debug without logging payloads. */
  eventKeys?: string[];
}

/**
 * Thrown when an invocation is not an HTTP event (timer trigger, queue event, …).
 *
 * The invocation is deliberately failed instead of being answered by the web
 * framework: FC/SCF/Lambda only mark an invocation as failed when the handler
 * throws, and a non-HTTP invocation that "succeeds" without doing its work is
 * invisible until someone notices the job never ran (issue #22).
 */
export class UnsupportedEventError extends Error {
  readonly provider: string;
  readonly kind: UnsupportedEventKind;
  readonly detail?: string;
  readonly eventKeys: string[];

  constructor({ provider, kind, detail, eventKeys = [] }: UnsupportedEventErrorOptions) {
    super(
      `Unsupported ${kind} invocation for provider "${provider}". ` +
        `Register an event handler or pass { onUnhandledEvent: 'ignore' } for legacy HTTP dispatch.`,
    );

    this.name = 'UnsupportedEventError';
    this.provider = provider;
    this.kind = kind;
    this.detail = detail;
    this.eventKeys = eventKeys;
    // Preserve explicit programmatic access without including user-controlled
    // keys or trigger names in error messages, JSON or default log output.
    Object.defineProperty(this, 'eventKeys', { enumerable: false });
    Object.defineProperty(this, 'detail', { enumerable: false });
  }
}

/**
 * Top-level keys of a raw invocation, used to make an `UnsupportedEventError`
 * actionable without dumping the payload (which may carry user data) into logs.
 */
export const eventKeysOf = (event: unknown): string[] => {
  const parsed = decodeRawEvent(event);

  if (Array.isArray(parsed)) {
    return ['<array>'];
  }

  if (parsed !== null && typeof parsed === 'object') {
    return Object.keys(parsed);
  }

  return [];
};
