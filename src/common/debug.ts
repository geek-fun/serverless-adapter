import getDebug from 'debug';
import type { CloudProvider, EventKind, ProviderContext } from '../types';

export const debug = getDebug('serverless-adapter');

export type InvocationStage =
  | 'detection'
  | 'classification'
  | 'normalization'
  | 'application'
  | 'response';

// Render only adapter-owned fields and the runtime correlation ID. Never serialize
// an event, context, application error, request or response, even in debug mode.
export function invocationLog(context: ProviderContext) {
  const start = Date.now();
  const ids = context as { requestId?: unknown; request_id?: unknown; awsRequestId?: unknown };
  const id = ids?.requestId ?? ids?.request_id ?? ids?.awsRequestId;
  const requestId = typeof id === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(id) ? id : undefined;

  return (
    provider?: CloudProvider,
    kind?: EventKind,
    errorCategory?: InvocationStage,
    statusCode?: number,
  ) => {
    debug('%j', {
      provider,
      kind,
      requestId,
      durationMs: Date.now() - start,
      outcome: errorCategory ? 'error' : 'success',
      errorCategory,
      statusCode,
    });
  };
}
