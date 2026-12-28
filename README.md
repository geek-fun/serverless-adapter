<div align="center">

<img src="docs/brand/brand.jpg" alt="Serverless-Adapter" width="360" />

# Serverless-Adapter

**Run your Express, Koa, or Hono app on any serverless platform — no rewrites.**

**One handler. Multi-cloud. Automatic provider detection.**

**Express · Koa · Hono — Aliyun FC · Tencent SCF · Volcengine veFaaS · AWS Lambda · Cloudflare Workers.**

[![Release](https://img.shields.io/github/v/release/geek-fun/serverless-adapter?color=orange&label=release&logo=github)](https://github.com/geek-fun/serverless-adapter/releases)
[![npm version](https://img.shields.io/npm/v/@geek-fun/serverless-adapter?color=orange&logo=npm)](https://www.npmjs.com/package/@geek-fun/serverless-adapter)
[![npm downloads](https://img.shields.io/npm/dm/@geek-fun/serverless-adapter?color=orange&logo=npm)](https://www.npmjs.com/package/@geek-fun/serverless-adapter)
[![Node.js CI](https://github.com/geek-fun/serverless-adapter/actions/workflows/node.yml/badge.svg)](https://github.com/geek-fun/serverless-adapter/actions/workflows/node.yml)
[![codecov](https://codecov.io/gh/geek-fun/serverless-adapter/graph/badge.svg?token=lw1AJuX9S9)](https://codecov.io/gh/geek-fun/serverless-adapter)
[![Known Vulnerabilities](https://snyk.io/test/github/geek-fun/serverless-adapter/badge.svg)](https://snyk.io/test/github/geek-fun/serverless-adapter)
[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg?logo=apache)](LICENSE)
[![Stars](https://img.shields.io/github/stars/geek-fun/serverless-adapter?logo=github)](https://github.com/geek-fun/serverless-adapter/stargazers)

<p>
  <img src="https://img.shields.io/badge/Node.js_%E2%89%A5_16-339933?logo=nodedotjs&logoColor=white"/>
  <img src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white"/>
  <img src="https://img.shields.io/badge/Express-000000?logo=express&logoColor=white"/>
  <img src="https://img.shields.io/badge/Koa-33333D"/>
  <img src="https://img.shields.io/badge/Hono-E10098?logo=hono&logoColor=white"/>
</p>
<p>
  <img src="https://img.shields.io/badge/Aliyun%20FC-FF6A00?logo=alibabacloud&logoColor=white"/>
  <img src="https://img.shields.io/badge/Tencent%20SCF-0A9AED?logo=tencentqq&logoColor=white"/>
  <img src="https://img.shields.io/badge/Volcengine%20veFaaS-1677FF"/>
  <img src="https://img.shields.io/badge/AWS%20Lambda-232F3E?logo=amazonwebservices&logoColor=white"/>
  <img src="https://img.shields.io/badge/Cloudflare%20Workers-F38020?logo=cloudflare&logoColor=white"/>
</p>

[npm](https://www.npmjs.com/package/@geek-fun/serverless-adapter) · [Releases](https://github.com/geek-fun/serverless-adapter/releases) · [Issues](https://github.com/geek-fun/serverless-adapter/issues)

English · [简体中文](README.zh-CN.md)

</div>

---

Serverless-Adapter is a thin adapter layer that runs **Express**, **Koa**, and **Hono** applications on serverless platforms across five cloud providers. Your app code never changes: the adapter translates each platform's invocation event into framework requests, and framework responses back into the platform's response envelope — with **automatic provider detection**, so the same handler deploys unchanged across clouds.

## Contents

- [Key Features](#key-features)
- [Supported Cloud Providers](#supported-cloud-providers)
- [Supported Frameworks](#supported-frameworks)
- [Quick Start](#quick-start)
- [API Reference](#api-reference)
- [Timer and non-HTTP triggers](#timer-and-non-http-triggers)
- [Provider Detection](#provider-detection)
- [Local compatibility and verification](#local-compatibility-and-verification)
- [Contributing](#contributing)
- [Related Projects](#related-projects)
- [Community](#community)

## Key Features

- **Multi-cloud, one handler** — deploy the same app to Alibaba Cloud FC, Tencent Cloud SCF, Volcengine veFaaS, AWS Lambda, and Cloudflare Workers without per-cloud glue code.
- **Automatic provider detection** — the adapter inspects the invocation context and routes to the right provider; an explicit override is available when you need it.
- **Timer & non-HTTP triggers, done right** — a normalized, provider-agnostic `TimerEvent` envelope, conservative event classification, and loud failures for unmatched non-HTTP invocations instead of silently swallowed events.
- **Framework agnostic** — Express 4/5, Koa 2/3, and Hono 4 are supported; your routes, middleware, and handlers stay untouched.
- **TypeScript-first** — full type inference, with the handler's result type narrowing automatically once non-HTTP events are configured (`ServerlessHandler<Result>`).
- **Lightweight** — only two runtime dependencies (`debug`, `raw-body`).

## Supported Cloud Providers

| Provider               | Service                         | Status       | Trigger Type                            |
| ---------------------- | ------------------------------- | ------------ | --------------------------------------- |
| Alibaba Cloud (Aliyun) | Function Compute                | ✅ Supported | API Gateway and FC3 built-in HTTP       |
| Tencent Cloud          | Serverless Cloud Function (SCF) | ✅ Supported | Function URL                            |
| Volcengine             | veFaaS (函数服务)               | ✅ Supported | API Gateway                             |
| AWS                    | Lambda + API Gateway            | ✅ Supported | API Gateway (REST API v1 & HTTP API v2) |
| Cloudflare             | Workers                         | ✅ Supported | fetch (Request → Response)              |

> **Note**: Tencent retired the SCF API Gateway trigger (service ended 2025-06-30); this adapter supports the Function URL (函数 URL) event-function format. Web 函数 (Web functions, raw HTTP on port 9000) mode needs no adapter and is out of scope.

## Supported Frameworks

| Framework | Version | Status       |
| --------- | ------- | ------------ |
| Express   | 4.x     | ✅ Supported |
| Express   | 5.x     | ✅ Supported |
| Koa       | 2.x     | ✅ Supported |
| Koa       | 3.x     | ✅ Supported |
| Hono      | 4.x     | ✅ Supported |

> **Note**: Hono support requires Node.js >= 18 (for Web API Request/Response globals).
> Express and Koa continue to support Node.js >= 16.

## Quick Start

### Prerequisites

- Node.js >= 16.x

### Install

```bash
npm install @geek-fun/serverless-adapter
```

### Usage

#### Auto-detect Provider (Recommended)

The adapter automatically detects the cloud provider based on the context object:

```typescript
import express from 'express';
import serverlessAdapter from '@geek-fun/serverless-adapter';

const app = express();

app.get('/', (req, res) => {
  res.json({ message: 'Hello World!' });
});

// Auto-detect provider based on context
export const handler = serverlessAdapter(app);
```

#### Explicit Provider Selection

You can explicitly specify the provider:

```typescript
import express from 'express';
import serverlessAdapter from '@geek-fun/serverless-adapter';

const app = express();

app.get('/', (req, res) => {
  res.json({ message: 'Hello from Tencent Cloud!' });
});

// Explicitly specify Tencent provider
export const main_handler = serverlessAdapter(app, { provider: 'tencent' });
```

#### Aliyun Function Compute Example

```typescript
import express from 'express';
import serverlessAdapter from '@geek-fun/serverless-adapter';

const app = express();

app.get('/api/users', (req, res) => {
  res.json({ users: [] });
});

// Handler for Aliyun Function Compute
export const handler = serverlessAdapter(app);
```

#### Tencent SCF Example

```typescript
import express from 'express';
import serverlessAdapter from '@geek-fun/serverless-adapter';

const app = express();

app.get('/api/users', (req, res) => {
  res.json({ users: [] });
});

// Handler for Tencent SCF
export const main_handler = serverlessAdapter(app, { provider: 'tencent' });
```

#### Volcengine veFaaS Example

```typescript
import express from 'express';
import serverlessAdapter from '@geek-fun/serverless-adapter';

const app = express();

app.get('/api/users', (req, res) => {
  res.json({ users: [] });
});

// Handler for Volcengine veFaaS
export const handler = serverlessAdapter(app, { provider: 'volcengine' });
```

#### Cloudflare Workers Example

```typescript
import express from 'express';
import serverlessAdapter from '@geek-fun/serverless-adapter';

const app = express();

app.get('/api/users', (req, res) => {
  res.json({ users: [] });
});

const handler = serverlessAdapter(app, { provider: 'cloudflare' });

export default {
  async fetch(request: Request, context: ExecutionContext): Promise<Response> {
    const result = await handler(request, context);
    const headers = new Headers(result.headers as Record<string, string>);
    (result.multiValueHeaders ?? {}).setCookie?.forEach((cookie) => headers.append('set-cookie', cookie));

    const body = result.isBase64Encoded
      ? Buffer.from(result.body, 'base64')
      : result.body;

    return new Response(body, { status: result.statusCode, headers });
  },
};
```

#### Hono Example

```typescript
import { Hono } from 'hono';
import serverlessAdapter from '@geek-fun/serverless-adapter';

const app = new Hono();

app.get('/', (c) => c.json({ message: 'Hello from Hono!' }));

// Auto-detect provider based on context
export const handler = serverlessAdapter(app);
```

## API Reference

### `serverlessAdapter(app, options?)`

Creates a serverless handler for your Express, Koa, or Hono application. This
positional form is the canonical shape for HTTP-only apps.

#### Parameters

| Parameter                  | Type                                                             | Required | Description                                                                                                                                                                                  |
| -------------------------- | ---------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app`                      | `Express \| Koa \| Hono`                                         | Yes      | Express, Koa, or Hono application instance                                                                                                                                                   |
| `options.provider`         | `'aliyun' \| 'tencent' \| 'volcengine' \| 'aws' \| 'cloudflare'` | No       | Explicitly specify cloud provider (auto-detected if omitted)                                                                                                                                  |
| `options.events`           | `{ timer?, nonHttp? }`                                           | No       | Handlers for non-HTTP triggers, keyed by event kind — see [Timer and non-HTTP triggers](#timer-and-non-http-triggers)                                                                          |
| `options.onUnhandledEvent` | `'error' \| 'ignore'`                                            | No       | What to do with a non-HTTP invocation that has no matching `events` handler. Defaults to `'error'` (throw); `'ignore'` restores the historical behaviour — see [Timer and non-HTTP triggers](#timer-and-non-http-triggers) |

#### Returns

A function that handles serverless events. Its result type follows the form:

```typescript
// HTTP-only forms (positional app, no `events` handlers): the HTTP envelope
(event: ProviderEvent, context: ProviderContext) =>
  Promise<{
    statusCode: number;
    body: string;
    headers: Record<string, string>;
    isBase64Encoded?: boolean;
  }>;

// Any form with `events` handlers: the invocation may be a timer / queue event,
// so the result is whatever that handler returned — `ServerlessHandler<unknown>`
(event: ProviderEvent, context: ProviderContext) => Promise<unknown>;
```

HTTP invocations return the envelope; the result of a timer / non-HTTP invocation
is whatever the corresponding `events` handler returned, passed through
verbatim. The types mirror that exactly: once `events` handlers are configured the
handler is typed `ServerlessHandler<unknown>`, so the compiler does not pretend a
timer result is an HTTP envelope. `ServerlessHandler<Result>` and
`ServerlessHandlerResult` are exported for annotating your own code.

### `serverlessAdapter({ provider, events: { http, timer } })` (symmetric form)

For multi-trigger functions the HTTP app can be declared inside `events`, next
to the other handlers. Both forms are accepted — the first argument is
unambiguous to tell apart (an Express app is a function, Koa exposes
`.callback`, Hono exposes `.fetch`, an options object has none of those):

```typescript
// HTTP-only app — canonical, unchanged
serverlessAdapter(app, { provider: 'volcengine' });

// multi-trigger function (HTTP + timer) — uniform, recommended for this case
serverlessAdapter({
  provider: 'volcengine',
  events: { http: app, timer: runTimerJob },
});
```

The symmetric form takes the same `provider` / `onUnhandledEvent` options; the
positional form stays canonical for HTTP-only apps.

## Runtime config (`@geek-fun/serverless-adapter/config`)

Deploying a service that references `${config_sets.*}` injects `SI_CONFIG_TOKEN`
and `SI_CONSOLE_URL`. The SDK reads released values. Editing a draft never
changes the runtime snapshot. Read related fields from a single snapshot.

```typescript
import { createConfigSet } from '@geek-fun/serverless-adapter/config';

const config = createConfigSet();

export const handler = async () => {
  const { entries } = await config.snapshot();
  const host = entries.find(item => item.key === 'db.host')?.value;
  const password = entries.find(item => item.key === 'db.password')?.value;
  if (!host || !password) throw new Error('Missing database configuration');
};
```

The first read after the default 60-second TTL refreshes the snapshot. A release or
rollback becomes visible on a successful refresh. **Any failed refresh clears the
cache and rejects reads**, including timeouts, network outages, invalid responses,
401, 403, 429 and 5xx. No stale reads are allowed. The default timeout and retry
backoff are five seconds each. Reads during backoff fail. Use `refresh()` to retry
immediately. A revoked token needs replacement. Local mode reads
`.serverlessinsight/local-config.json` only when both the token and URL are absent.
Local workspaces set `SI_LOCAL_CONFIG_FILE` to a private per-service projection.
An explicit `localFilePath` takes precedence. A missing projection fails closed
even if a stale working-directory snapshot exists.

## Timer and non-HTTP triggers

On Aliyun FC, Tencent SCF, Volcengine veFaaS and AWS Lambda **one function has one
handler and every trigger type is delivered to it as a different event shape**. A
timer trigger, a queue event or an object-storage notification therefore reaches
the same handler as an HTTP request — but it carries no request to build and no
HTTP response contract to satisfy.

Dispatching such an invocation into the web framework answers a request nobody
made, and the platform records the invocation as **successful**: a scheduled job
then silently never runs. The adapter therefore classifies every invocation
before it is normalized. With `events` handlers registered, non-HTTP invocations
are routed to them; without a matching handler the invocation fails loudly:

```typescript
const http = serverlessAdapter(app);

export const handler = (event, context) => http(event, context);
// An unhandled timer rejects with UnsupportedEventError.
// The error reports the provider and invocation kind.
```

### Handling timers with `events.timer`

Register an `events.timer` handler and the adapter normalizes every positively
identified timer invocation into a provider-agnostic `TimerEvent` for you:

```typescript
import serverlessAdapter from '@geek-fun/serverless-adapter';

const runTimerJob = async (event: TimerEvent) => {
  console.log(`timer ${event.triggerName} fired at ${event.triggerTime}`);
  if (event.payload?.job === 'billing-run') {
    await runBillingRun();
  }
  // the return value is passed through to the platform verbatim —
  // it is never wrapped into a fake statusCode/body
};

export const handler = serverlessAdapter(app, {
  provider: 'aliyun',
  events: {
    timer: runTimerJob,
    // anything positively identified as non-HTTP but not a timer
    // (queue events, object-storage notifications, …)
    nonHttp: (raw, context) => handleOtherTrigger(raw, context),
  },
});
```

The normalized envelope is identical across providers:

```typescript
export type TimerEvent = {
  provider: CloudProvider; // informational (logs/telemetry), never a dispatch key
  triggerName?: string;
  triggerTime?: string;
  payload?: unknown;       // JSON-parsed when parseable, otherwise the raw string
  raw: unknown;            // the untouched platform event — never lose information
};
```

Or use the symmetric form, which reads the same as the deployment it describes:

```typescript
export const handler = serverlessAdapter({
  provider: 'aliyun',
  events: { http: app, timer: runTimerJob },
});
```

Notes:

- An error thrown inside `events.timer` / `events.nonHttp` propagates and fails
  the invocation — it is never converted into a `500` HTTP response.
- `onUnhandledEvent` only governs invocations **without** a matching handler:
  `'error'` (default) throws `UnsupportedEventError`; `'ignore'` restores the
  historical permissive dispatch. An explicit handler always wins.

| Invocation                                 | With matching `events` handler | Default (`'error'`)                        | `'ignore'`                 |
| ------------------------------------------ | ------------------------------ | ------------------------------------------ | -------------------------- |
| HTTP event                                 | handled by the framework       | handled by the framework                   | handled by the framework   |
| Timer event                                | `events.timer` (normalized)    | `UnsupportedEventError` — invocation fails | dispatched anyway (legacy) |
| Recognized non-HTTP event of another kind  | —                              | `UnsupportedEventError` — invocation fails | dispatched anyway (legacy) |
| Unrecognized event                         | `events.nonHttp` (raw)         | `UnsupportedEventError` — invocation fails | dispatched anyway (legacy) |

Failing the invocation matters: FC / SCF / Lambda only mark an invocation as
failed when the handler throws, which is what puts it into logs, alerts and the
platform's retry policy. `onUnhandledEvent: 'ignore'` exists only as a
deprecation escape hatch for code that relied on the previous permissive
behaviour.

What is recognized per provider:

| Provider          | Recognized timer envelope                                                                       | Notes                                                                                                                                                                                                                   |
| ----------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Aliyun FC3        | `{triggerTime, triggerName, payload}`                                                           | Delivered as a Buffer; plain objects (e.g. `si local`) are accepted as well                                                                                                                                              |
| Tencent SCF       | `{Type: 'Timer', TriggerName, Time, Message}`                                                    | —                                                                                                                                                                                                                       |
| Volcengine veFaaS | CloudEvents `{id, source: '/faas/event/timer/{timer_id}', type: 'faas.timer.event', time, data}` | `triggerName` is the timer id parsed from `source` (the event carries no trigger name), `triggerTime` is `time` and `payload` is `data`. The legacy SCF-style envelope remains supported with a known provider. TOS / MQ / TLS CloudEvents are `unknown` and reach `events.nonHttp` |
| AWS               | `{version, id, 'detail-type': 'Scheduled Event', source: 'aws.events', resources: [rule ARN]}`   | The rule name from `resources[0]` becomes `triggerName` (`id` as fallback) and `detail` becomes `payload`. An EventBridge **Scheduler** invoking the function with a custom input is indistinguishable from a hand-written event; it is reported as `unknown` and reaches `events.nonHttp` |
| Cloudflare        | —                                                                                               | Cron Triggers are delivered to the Worker's separate `scheduled()` export, which this adapter never sees — see [Cloudflare boundary](#cloudflare-boundary)                                                                |

What is recognized as an HTTP event, per provider:

| Provider          | HTTP fields                                                                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Aliyun FC3 | Gateway events use `path` and `httpMethod`. [Built-in HTTP triggers](https://help.aliyun.com/zh/functioncompute/http-trigger-invoking-function) use the encoded `rawPath` and `requestContext.http.method`. A supplied raw query preserves repetitions. Comma-joined fields stay intact. |
| AWS | API Gateway v1 and ALB use `path` and `httpMethod`. HTTP API v2 uses `version: '2.0'`. |
| Tencent SCF | [Function URL](https://intl.cloud.tencent.com/document/product/583/69491) uses `httpMethod`, optional `path` and `queryString`. Legacy API Gateway uses `queryStringParameters` or `requestContext`. |
| Volcengine veFaaS | [API Gateway](https://docs.volcengine.com/docs/vefaas/trigger-event-message-structure?lang=en) uses `path`, `httpMethod`, `queryStringParameters` and `pathParameters`. Legacy `method` and `query` are accepted. |

### Cloudflare boundary

Cloudflare Workers separates the entrypoints at the runtime level: `fetch` and
`scheduled` are distinct exports the adapter cannot intercept. Compose them in
the Worker entrypoint instead:

```typescript
import serverlessAdapter from '@geek-fun/serverless-adapter';

const handler = serverlessAdapter(app);

export default {
  fetch: (request, env, ctx) => handler(request, ctx),
  scheduled: (controller, env, ctx) => runTimerJob({ /* your own shape */ }),
};
```

### Keeping your own entrypoint (manual recipe)

If you prefer to classify in your own entrypoint instead of registering
`events` handlers, the normalization is exported for reuse:

```typescript
import serverlessAdapter, { isTimerEvent, normalizeTimerEvent } from '@geek-fun/serverless-adapter';

const http = serverlessAdapter(app, { provider: 'aliyun' });

export const handler = async (event, context) => {
  // Pass the provider your deployment targets: without it, both helpers scan
  // every provider's markers and attribute the event to the first match.
  const timer = normalizeTimerEvent(event, 'aliyun');

  if (timer?.triggerName === 'billing-run') {
    return runBillingRun(timer);
  }

  if (isTimerEvent(event, 'aliyun')) {
    return someOtherTimer(event); // a timer, but not one this function handles
  }

  return http(event, context);
};
```

Classification is conservative: `http` only when the event positively matches a
known HTTP shape, `timer` only for a positively identified timer envelope,
everything else `unknown`. Never guess.

## Provider Detection

The adapter checks the invocation context and provider-specific event markers. If multiple providers match or none does, select the provider explicitly.

| Provider   | Detection Fields                                         |
| ---------- | -------------------------------------------------------- |
| Aliyun     | `service.name`, `tracing`, `logger`, credentials with `function.memory`, or a request ID with the FC3 v1 built-in envelope   |
| Tencent    | `tencentcloud_region`, `tencentcloud_appid`, `namespace` |
| Volcengine | `requestId` and `region` with account, credentials or memory metadata. With only `requestId`, require a matching `x-faas-request-id` on HTTP or the `faas.timer.event` type               |
| AWS        | `awsRequestId`, `invokedFunctionArn`, `functionName`     |
| Cloudflare | web `Request` event + `waitUntil` on context             |

## Local compatibility and verification

### HTTP bodies and errors

The FC3, SCF and veFaaS adapters accept a parsed event object, a UTF-8 JSON string or a Buffer containing UTF-8 JSON. The outer event encoding is independent of the HTTP body. Unknown events fail before invoking an application unless an explicit non-HTTP handler or the legacy ignore option is configured.

For `application/x-www-form-urlencoded`, parsed objects are reconstructed as UTF-8 form fields. Header names and the media type are case-insensitive. Strings, booleans and finite numbers become field values. A null field becomes an empty value. A nonempty array of these values produces repeated keys in order. Nested objects, nested or empty arrays and a conflicting Base64 flag on a parsed form are rejected with 400. An unsupported charset on a reconstructed form returns 415. Other object bodies keep JSON serialization.

Raw strings and Buffers retain their bytes. Base64 strings are decoded on transports that support them. The request length reflects the bytes delivered. A gateway may have already discarded field order, duplicate keys or encoding choices such as `+` versus `%20`. For byte-based webhook signatures, use a byte-preserving path. Reconstructed fields only support semantic comparisons.

SCF Function URL and veFaaS use a text response envelope with `statusCode`, `headers` and `body`. These paths reject binary request representations with 415 and unsupported binary or multiple Set-Cookie responses with 501. A single cookie and redirect location are preserved. An application exception returns a generic 500 in the correct envelope. Gateway and FC3 paths that carry Base64 flags retain their binary support.

With `DEBUG=serverless-adapter`, the adapter records provider, event kind, a bounded runtime request ID where available, duration, outcome, HTTP status and failure stage. The adapter excludes headers, payloads, credentials, raw contexts and exceptions. `UnsupportedEventError.detail` and `eventKeys` remain available to the caller. Do not forward those fields without review. Application middleware, framework loggers and non-HTTP handler exceptions remain under application control.

### Run the comparison

The versioned [Local v1 manifest](fixtures/local-v1.json) is also available as `require('@geek-fun/serverless-adapter/fixtures/local-v1.json')`. It contains synthetic data. A `documented` source means the shape follows a provider example. A `synthetic` source is a constructed control. Neither is a capture from a running cloud account.

- `npm test` runs the offline matrix. It compares the declared route, query, cookie, body, status and invocation count with Express, Koa and Hono using automatic and explicit provider selection. The same entry point receives a timer. The five-provider form tests exercise the shared request builder only.
- For a separate CLI check, build the adapter and point the runner at an installed ServerlessInsight package. The optional second path selects a separately installed adapter, for example a local npm tarball installed in a test project.

```sh
npm run build
node tests/local-cli/check.cjs /path/to/node_modules/@geek-fun/serverlessinsight
```

Run on an isolated development machine. The CLI starts temporary HTTP listeners and may bind all interfaces. The runner sends synthetic requests to loopback, uses an isolated home, starts no deployment and waits for a real local timer on each provider. Allow at least one minute for veFaaS. JSON results compare a direct handler with the three frameworks for a successful order and a business rejection. Exit codes are 0 for pass, 1 for mismatch and 2 for a harness error.

The CLI currently produces a gateway-style FC event. The built-in FC3 HTTP case has an independent fixture. The host Node version may differ from the declared runtime. Before claiming cloud parity, compare the same package versions in an isolated account with a successful request, a failure and a timer for every claimed path. Keep missing or blocked evidence separate from successful offline comparisons.

## Contributing

Contributions are welcome! To work on the adapter locally:

```bash
git clone https://github.com/geek-fun/serverless-adapter.git
cd serverless-adapter
npm install
npm test           # runs Jest with coverage — 85% thresholds on all metrics are enforced
npm run lint:check # ESLint + Prettier
npm run build      # TypeScript build
```

Please include tests for any new code or bug fix — the coverage gates in
`jest.config.cjs` (85% statements / branches / functions / lines) must keep
passing. Open an issue first for larger changes so we can align on the design.

## Related Projects

- [ServerlessInsight](https://github.com/geek-fun/serverlessinsight) — define your serverless infrastructure in YAML and deploy it across Alibaba Cloud, Tencent Cloud, Huawei Cloud, and Volcengine. Pair it with this adapter: ServerlessInsight provisions the function and gateway, this adapter makes your framework app run on it.

## Community

Scan the QR code to follow **GEEKFUN** on WeChat (search "GEEKFUN") for project updates:

<p align="center">
  <img src="docs/images/wechat_official.png" width="300" alt="WeChat: search for GEEKFUN">
</p>

<p align="center">
  <a href="https://x.com/geekfun_club"><img src="https://img.shields.io/badge/X-Follow-000000?logo=x&logoColor=white" alt="X / Twitter" /></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://www.youtube.com/@geekfun-club"><img src="https://img.shields.io/badge/YouTube-Subscribe-FF0000?logo=youtube&logoColor=white" alt="YouTube" /></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://github.com/geek-fun"><img src="https://img.shields.io/badge/GitHub-Follow-181717?logo=github&logoColor=white" alt="GitHub" /></a>
</p>

## License

[Apache-2.0](LICENSE)

---

<div align="center">

English · [简体中文](README.zh-CN.md)

</div>
