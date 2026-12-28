import { Hono } from 'hono';
import express from 'express4';
import { format } from 'node:util';
import adapter, {
  CloudProvider,
  ProviderContext,
  UnsupportedEventError,
  detectProvider,
  getProvider,
} from '../src';
import { debug } from '../src/common';
import { constructFrameworkContext } from '../src/context';
import cases from '../fixtures/local-v1.json';
import { defaultContext } from './fixtures/fcContext';
import {
  createTencentContext,
  createTencentEvent,
  createTencentFunctionUrlEvent,
} from './fixtures/tencentContext';

describe('Local routing and independent response contracts', () => {
  it('keeps the encoded FC path and repeated query pairs when a raw query is available', async () => {
    const event = {
      version: 'v1',
      rawPath: '/orders/a%2Fb',
      rawQueryString: 'tag=a%2Bb&tag=c+d&empty=',
      queryParameters: { tag: 'a+b,c d' },
      requestContext: { http: { method: 'PATCH', path: '/orders/a/b' } },
    };
    const app = new Hono();
    app.patch('/orders/:id', (c) =>
      c.json({ path: c.req.path, values: c.req.queries('tag'), empty: c.req.query('empty') }),
    );
    const result = await adapter(app)(event, { requestId: 'fc' });
    expect(JSON.parse(result.body)).toEqual({
      path: '/orders/a%2Fb',
      values: ['a+b', 'c d'],
      empty: '',
    });
  });

  it('does not invent repeated keys from a comma-joined gateway field', async () => {
    const app = new Hono();
    app.post('/orders', (c) => c.json(c.req.queries('tag')));
    const result = await adapter(app)(
      { ...cases.http[1].event, queryParameters: { tag: 'a,b' } },
      defaultContext,
    );
    expect(JSON.parse(result.body)).toEqual(['a,b']);
  });

  it('requires an unambiguous provider and a positive HTTP marker', async () => {
    const hit = jest.fn();
    const app = new Hono();
    app.all('*', (c) => {
      hit();
      return c.text('wrong');
    });
    const generic = { httpMethod: 'POST', path: '/orders', headers: {} };
    expect(detectProvider(generic, { requestId: 'shared' })).toBeUndefined();
    expect(detectProvider('not json', { requestId: 'shared' })).toBeUndefined();
    const invalidJson = Buffer.concat([
      Buffer.from('{"httpMethod":"POST","path":"/orders","body":"'),
      Buffer.from([255]),
      Buffer.from('"}'),
    ]);
    await expect(adapter(app)(invalidJson, defaultContext)).rejects.toThrow(UnsupportedEventError);
    expect(detectProvider(generic, undefined as unknown as ProviderContext)).toBeUndefined();
    expect(
      detectProvider(
        { ...generic, headers: { 'x-faas-request-id': 'someone-else' } },
        { requestId: 'shared' },
      ),
    ).toBeUndefined();
    expect(
      detectProvider(generic, { ...defaultContext, ...createTencentContext() }),
    ).toBeUndefined();
    for (const [provider, event] of [
      ['aliyun', { rawPath: '/orders' }],
      ['aliyun', { path: '/orders' }],
      ['tencent', { requestContext: {} }],
      ['tencent', { queryStringParameters: {} }],
      ['volcengine', { path: '/orders', method: 'process' }],
      ['volcengine', { ...generic, type: 'tos.event' }],
    ] as const) {
      await expect(adapter(app, { provider })(event, defaultContext)).rejects.toThrow(
        UnsupportedEventError,
      );
    }
    for (const name of ['aliyun', 'volcengine', 'tencent'] as const) {
      expect(() => getProvider(name)!.normalizeEvent('not json')).toThrow();
    }
    expect(hit).not.toHaveBeenCalled();
  });

  it.each(cases.http)(
    '$id preserves multipart data, redirects and cookies',
    async ({ event, context }) => {
      const app = new Hono();
      app.post('/orders', async (c) => {
        const body = await c.req.parseBody();
        c.header('set-cookie', 'confirmed=' + body.id + '; HttpOnly');
        return c.redirect('/orders/' + body.id, 303);
      });
      const body =
        '--sample\r\nContent-Disposition: form-data; name="id"\r\n\r\n42\r\n--sample--\r\n';
      const result = await adapter(app)(
        {
          ...event,
          body,
          headers: { ...event.headers, 'content-type': 'multipart/form-data; boundary=sample' },
        },
        context as ProviderContext,
      );
      expect(result.statusCode).toBe(303);
      expect(result.headers).toMatchObject({
        'set-cookie': 'confirmed=42; HttpOnly',
        location: '/orders/42',
      });
    },
  );

  it.each(cases.http)(
    '$id exposes unsupported binary or multi-cookie responses',
    async ({ event, context, provider }) => {
      const app = new Hono();
      const bytes = new Uint8Array([255, 0, 128, 1]);
      app.post('/orders', (c) => {
        if (c.req.header('accept') === 'cookies') {
          c.header('set-cookie', 'a=1', { append: true });
          c.header('set-cookie', 'b=2', { append: true });
          return c.text('ok');
        }
        return new Response(bytes, { headers: { 'content-type': c.req.header('accept')! } });
      });
      const invoke = adapter(app);
      const send = (accept: string) =>
        invoke({ ...event, headers: { ...event.headers, accept } }, context as ProviderContext);
      for (const type of ['image/png', 'application/octet-stream']) {
        const result = await send(type);
        if (provider === 'aliyun') {
          expect(result).toMatchObject({
            statusCode: 200,
            isBase64Encoded: true,
            body: Buffer.from(bytes).toString('base64'),
          });
        } else {
          expect(result).toEqual({
            statusCode: 501,
            body: 'Unsupported response representation',
            headers: {},
          });
        }
      }
      const cookies = await send('cookies');
      if (provider === 'aliyun')
        expect(cookies.multiValueHeaders?.['set-cookie']).toEqual(['a=1', 'b=2']);
      else expect(cookies.statusCode).toBe(501);
    },
  );

  it.each(cases.http.slice(2))(
    '$id rejects binary inputs before invoking a text-only handler',
    async ({ event, context }) => {
      const fetch = jest.fn();
      const invoke = adapter({ fetch });
      for (const input of [
        { body: 'AP8=', isBase64Encoded: true },
        { body: Buffer.from([0xff]) },
      ]) {
        const result = await invoke({ ...event, ...input }, context as ProviderContext);
        expect(result).toEqual({ statusCode: 415, headers: {}, body: 'Unsupported Media Type' });
      }
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('retains the request stream, address and reconstructed form in the legacy context', async () => {
    for (const header of ['x-forwarded-for', 'x-real-ip']) {
      const event = {
        path: '/orders',
        httpMethod: 'POST',
        headers: {
          [header]: header === 'x-real-ip' ? ' 127.0.0.1 ' : '127.0.0.1, 127.0.0.2',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: { a: '+' },
      };
      const { request } = constructFrameworkContext(
        Buffer.from(JSON.stringify(event)),
        defaultContext,
      );
      expect(request.socket.remoteAddress).toBe('127.0.0.1');
      expect(request.body?.toString()).toBe('a=%2B');
      request.socket.read(0);
      await new Promise<void>((resolve) => request.socket.write('probe', () => resolve()));
      request.socket.end();
      request.socket.destroy();
    }
  });

  it('keeps separate raw bytes on a base64 gateway request', async () => {
    const raw = 'id=1&id=2&space=%20&plus=%2B';
    const app = new Hono();
    app.post('/orders', async (c) => c.text(await c.req.text()));
    const input = {
      ...cases.http[1].event,
      headers: { 'content-type': cases.forms[1].contentType },
      isBase64Encoded: true,
      body: Buffer.from(raw).toString('base64'),
    };
    const result = await adapter(app)(input, defaultContext);
    expect(Buffer.from(result.body, 'base64').toString()).toBe(raw);
    expect(result.isBase64Encoded).toBe(true);
  });

  it('sanitizes Express parser failures and discards pending error headers', async () => {
    const app = express();
    app.use((_req, res, next) => {
      res.setHeader('set-cookie', 'PRIVATE_session');
      next();
    });
    app.post('/orders', express.json(), (_req, res) => res.send('wrong'));
    const result = await adapter(app)(
      { ...cases.http[0].event, body: '{"private":"PRIVATE_bad_json"' },
      defaultContext,
    );
    expect(result).toMatchObject({ statusCode: 400, body: 'Bad Request' });
    expect(JSON.stringify(result)).not.toContain('PRIVATE_');
  });

  it('isolates warm and overlapping Function URL and legacy gateway invocations', async () => {
    const makeService = (configuration: string) => {
      const app = new Hono();
      app.get('/api/test', async (c) => {
        const id = c.req.header('x-id');
        await Promise.resolve();
        c.header('set-cookie', configuration + '=' + id);
        return c.json({ configuration, id, cookie: c.req.header('cookie') });
      });
      return { api: adapter(app) };
    };
    const a = makeService('orders'),
      b = makeService('pricing');
    const check = async (service: typeof a, name: string, id: string, legacy: boolean) => {
      const headers = { 'x-id': id, cookie: 'session=' + id };
      const raw = legacy
        ? createTencentEvent({ headers })
        : createTencentFunctionUrlEvent({ headers });
      const result = await service.api(
        raw,
        createTencentContext({ request_id: id, function_name: 'api' }),
      );
      expect(JSON.parse(result.body)).toEqual({ configuration: name, id, cookie: headers.cookie });
      expect(result.headers['set-cookie']).toBe(name + '=' + id);
      expect('isBase64Encoded' in result).toBe(legacy);
      expect('multiValueHeaders' in result).toBe(legacy);
    };
    await check(a, 'orders', 'warm-1', true);
    await check(a, 'orders', 'warm-2', false);
    await Promise.all([
      check(a, 'orders', 'a', false),
      check(b, 'pricing', 'b', true),
      check(a, 'orders', 'c', true),
    ]);
  });
});

describe('diagnostic allowlist', () => {
  const enabled = debug.enabled;
  const log = debug.log;
  afterEach(() => {
    debug.enabled = enabled;
    debug.log = log;
    jest.restoreAllMocks();
  });

  it.each([false, true])('keeps secrets out of failures and traces (debug=%s)', async (verbose) => {
    const output: string[] = [];
    debug.enabled = verbose;
    debug.log = (...args: unknown[]) => output.push(format(...args));
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
    const headers = {
      authorization: 'PRIVATE_auth',
      cookie: 'PRIVATE_cookie',
      'x-api-key': 'PRIVATE_key',
      'content-type': 'application/x-www-form-urlencoded',
    };
    const event = { httpMethod: 'POST', path: '/orders', headers, body: 'PRIVATE_payload' };
    const context = {
      ...createTencentContext({ request_id: 'request-1' }),
      credentials: { securityToken: 'PRIVATE_token' },
      environ: 'PRIVATE_env',
    };
    const fetch = jest.fn().mockRejectedValue(new Error('PRIVATE_failure'));
    const invoke = adapter({ fetch });
    const result = await invoke(event, context);
    expect(result).toEqual({ statusCode: 500, headers: {}, body: 'Internal Server Error' });
    const bad = await invoke({ ...event, body: { name: { key: 'PRIVATE_invalid' } } }, context);
    expect(bad).toEqual({ statusCode: 400, headers: {}, body: 'Bad Request' });
    expect(fetch).toHaveBeenCalledTimes(1);

    const app = express();
    app.post('/orders', () => {
      throw new Error('PRIVATE_stack');
    });
    const response = await adapter(app)(event, context);
    expect(response.body).toBe('Internal Server Error');
    expect(errorLog).not.toHaveBeenCalled();
    const unknown = await invoke({ PRIVATE_key: 'PRIVATE_value' }, context).catch((error) => error);
    expect(unknown).toBeInstanceOf(UnsupportedEventError);
    expect(format(unknown)).not.toContain('PRIVATE_');
    expect(JSON.stringify(unknown)).not.toContain('PRIVATE_');
    constructFrameworkContext(Buffer.from(JSON.stringify(event)), {
      ...defaultContext,
      credentials: context.credentials as typeof defaultContext.credentials,
    });
    await expect(invoke(event, { requestId: 'bad\nPRIVATE_id' })).rejects.toThrow(
      /Unable to detect/,
    );

    const job = adapter({
      events: {
        http: { fetch },
        timer: () => {
          throw new Error('PRIVATE_timer');
        },
      },
    });
    await expect(
      job({ Type: 'Timer', TriggerName: 'PRIVATE_name', Message: 'PRIVATE_payload' }, context),
    ).rejects.toThrow('PRIVATE_timer');
    const logs = output.join('\n');
    expect(logs).not.toContain('PRIVATE_');
    if (verbose) {
      expect(logs).toContain('request-1');
      expect(logs).toContain('durationMs');
      expect(logs).toContain('outcome');
      for (const category of ['detection', 'classification', 'normalization', 'application'])
        expect(logs).toContain(category);
    } else expect(output).toEqual([]);
  });

  it('logs only the serving request ID and outcome for concurrent calls', async () => {
    debug.enabled = true;
    const logs: string[] = [];
    debug.log = (...args: unknown[]) => logs.push(format(...args));
    await Promise.all(
      cases.http.map(async ({ provider, context, event }) => {
        const run = adapter(
          { fetch: () => new Response('ok') },
          { provider: provider as CloudProvider },
        );
        await run(event, context as ProviderContext);
      }),
    );
    expect(logs).toHaveLength(4);
    for (const id of ['fc-1', 'fc-2', 'scf-1', 've-1']) {
      const lines = logs.filter((line) => line.includes(id));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('success');
      expect(lines[0]).not.toContain('sample=order');
    }
  });
});
