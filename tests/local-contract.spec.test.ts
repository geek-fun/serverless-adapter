import express from 'express5';
import Koa from 'koa3';
import koaBody from 'koa-body';
import { Hono } from 'hono';
import adapter, {
  CloudProvider,
  FrameworkApp,
  ProviderContext,
  UnsupportedEventError,
  detectProvider,
  getProvider,
} from '../src';
import cases from '../fixtures/local-v1.json';

// This application never reads the provider event. The root is a deliberate
// false positive for adapters that silently fall back to GET /.
const apps = {
  express: (hit: () => void) => {
    const app = express();
    app.use((_req, _res, next) => {
      hit();
      next();
    });
    app.get('/', (_req, res) => res.send('INDEX'));
    app.post('/orders', express.json(), express.urlencoded({ extended: false }), (req, res) => {
      res.status(201).json({
        method: req.method,
        path: req.path,
        query: req.query,
        cookie: req.headers.cookie,
        body: req.body,
      });
    });
    return app;
  },
  koa: (hit: () => void) => {
    const app = new Koa();
    app.use(koaBody({ urlencoded: true }));
    app.use((ctx) => {
      hit();
      if (ctx.method === 'GET' && ctx.path === '/') ctx.body = 'INDEX';
      if (ctx.method === 'POST' && ctx.path === '/orders') {
        ctx.status = 201;
        ctx.body = {
          method: ctx.method,
          path: ctx.path,
          query: ctx.query,
          cookie: ctx.headers.cookie,
          body: ctx.request.body,
        };
      }
    });
    return app;
  },
  hono: (hit: () => void) => {
    const app = new Hono();
    app.use(async (_ctx, next) => {
      hit();
      await next();
    });
    app.get('/', (c) => c.text('INDEX'));
    app.post('/orders', async (c) => {
      const req = c.req;
      const body = req.header('content-type')?.includes('json')
        ? await req.json()
        : await req.parseBody({ all: true });
      return c.json(
        {
          method: req.method,
          path: req.path,
          query: req.query(),
          cookie: req.header('cookie'),
          body,
        },
        201,
      );
    });
    return app;
  },
};

const encode = (event: Record<string, unknown>, representation: string) => {
  if (representation === 'object') return event;
  const json = JSON.stringify(event);
  return representation === 'buffer' ? Buffer.from(json) : json;
};

describe.each(Object.entries(apps))('Local v1 / %s', (_name, create) => {
  describe.each(cases.http)('$id', ({ provider, context, event, expected }) => {
    const cloud = provider as CloudProvider;
    const ctx = context as ProviderContext;
    const timer = cases.timers.find((t) => t.provider === provider)!;

    describe.each(cases.selection)('%s selection', (mode) => {
      const selected = mode === 'auto' ? undefined : cloud;

      it.each(cases.representations)(
        'serves HTTP and timer on the same entry point (%s)',
        async (representation) => {
          const hit = jest.fn();
          const job = jest.fn(() => 'scheduled');
          const handler = adapter({
            provider: selected,
            events: { http: create(hit) as FrameworkApp, timer: job },
          });
          const raw = encode(event, representation);
          if (!selected) expect(detectProvider(raw, ctx)?.name).toBe(provider);
          const response = (await handler(raw, ctx)) as { statusCode: number; body: string };
          const { status, invocations, ...fields } = expected;
          expect(response.statusCode).toBe(status);
          expect(JSON.parse(response.body)).toEqual(fields);
          expect(hit).toHaveBeenCalledTimes(invocations);
          expect(job).not.toHaveBeenCalled();

          const timerInput = encode(timer.event, representation);
          const timerCtx = timer.context as ProviderContext;
          await expect(handler(timerInput, timerCtx)).resolves.toBe('scheduled');
          const { invocations: jobs, httpInvocations, ...envelope } = timer.expected;
          expect(job).toHaveBeenCalledWith({ ...envelope, provider, raw: timerInput }, timerCtx);
          expect(job).toHaveBeenCalledTimes(jobs);
          expect(hit).toHaveBeenCalledTimes(invocations + httpInvocations);
        },
      );

      it.each(cases.forms)('parses $id with the real framework parser', async (sample) => {
        const hit = jest.fn();
        const run = adapter(create(hit) as FrameworkApp, { provider: selected });
        const input = {
          ...event,
          body: sample.body,
          headers: { ...event.headers, 'content-type': sample.contentType },
        };
        const result = await run(input, ctx);
        expect(result.statusCode).toBe(201);
        expect(JSON.parse(result.body).body).toEqual(sample.expected.fields);
        expect(hit).toHaveBeenCalledTimes(1);
      });
    });
  });
});

describe.each(cases.rejections)('$id', ({ provider, context, event, expected }) => {
  it.each(cases.selection)('rejects the event before dispatch (%s)', async (selection) => {
    const hit = jest.fn();
    const auto = selection === 'auto';
    const invoke = adapter(apps.hono(hit), {
      provider: auto ? undefined : (provider as CloudProvider),
    });
    const error =
      (auto ? expected.rejection : expected.explicitRejection) === 'classification'
        ? UnsupportedEventError
        : /Unable to detect/;
    await expect(invoke(event, context as ProviderContext)).rejects.toThrow(error);
    expect(hit).toHaveBeenCalledTimes(expected.invocations);
  });
});

describe('shared serialization (synthetic normalized inputs)', () => {
  const base = {
    path: '/orders',
    httpMethod: 'POST',
    queryParameters: {},
    pathParameters: {},
    isBase64Encoded: false,
    headers: {
      'cOnTent-TYpe': 'Application/X-WWW-Form-Urlencoded ; Charset="UTF-8"',
      'Content-Length': '1',
    },
  };

  describe.each(['aliyun', 'tencent', 'volcengine', 'aws', 'cloudflare'])('%s', (name) => {
    const provider = getProvider(name as CloudProvider)!;
    it.each(cases.forms)('preserves lengths, fields and available bytes in $id', (sample) => {
      const { request } = provider.createRequest({ ...base, body: sample.body });
      expect(request.headers['content-length']).toBe(String(sample.expected.byteLength));
      const bytes = request.body as Buffer;
      if (sample.expected.exactInputBytes) expect(bytes.toString()).toEqual(sample.body);
      const fields = new URLSearchParams(bytes.toString());
      for (const [key, value] of Object.entries(sample.expected.fields)) {
        expect(fields.getAll(key)).toEqual(Array.isArray(value) ? value : [value]);
      }
    });
    it('passes strings, bytes and base64 through and preserves non-form JSON', () => {
      const raw = Buffer.from('a=+&a=%20&b=%2b');
      expect(provider.createRequest({ ...base, body: raw }).request.body).toBe(raw);
      expect(
        provider.createRequest({ ...base, body: raw.toString('base64'), isBase64Encoded: true })
          .request.body,
      ).toEqual(raw);
      expect(provider.createRequest({ ...base, body: '{"id":1}' }).request.body?.toString()).toBe(
        '{"id":1}',
      );
      for (const type of [
        'application/json',
        'application/x-www-form-urlencoded-extra',
        'text/plain',
        '',
      ]) {
        const body = { attributes: { count: 1 } };
        expect(
          provider
            .createRequest({ ...base, body, headers: { 'content-type': type } })
            .request.body?.toString(),
        ).toEqual(JSON.stringify(body));
      }
    });
  });
  const fc = getProvider('aliyun')!;
  it('encodes finite scalars, blank values, null and repeated values', () => {
    const { request } = fc.createRequest({
      ...base,
      body: { a: 0, b: false, c: null, d: [true, 1, ' ', null] },
    });
    expect(request.body?.toString()).toBe('a=0&b=false&c=&d=true&d=1&d=+&d=');
  });
  it.each([
    [[]],
    [new Date()],
    [{ a: {} }],
    [{ a: [] }],
    [{ a: [[]] }],
    [{ a: NaN }],
    [{ a: undefined }],
  ])('rejects non-form data %j', (body) => {
    expect(() => fc.createRequest({ ...base, body })).toThrow('Invalid request body');
  });
  it('rejects conflicting encodings and unsupported charsets only for reconstructed forms', () => {
    const headers = { 'Content-Type': 'application/x-www-form-urlencoded; charset=iso-8859-1' };
    expect(() => fc.createRequest({ ...base, body: { a: 'x' }, isBase64Encoded: true })).toThrow(
      'Invalid request body',
    );
    expect(() => fc.createRequest({ ...base, headers, body: { a: 'x' } })).toThrow(
      'Unsupported body representation',
    );
    expect(fc.createRequest({ ...base, headers, body: 'x=%FF' }).request.body?.toString()).toBe(
      'x=%FF',
    );
  });
});
