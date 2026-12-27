import express from 'express4';
import bodyParser from 'body-parser';
import Koa from 'koa2';
import koaBody from 'koa-body';
import { Hono } from 'hono';
import {
  AWSProvider,
  AliyunProvider,
  CloudflareProvider,
  TencentProvider,
  VolcengineProvider,
} from '../src/providers';
import type { ServerlessEvent } from '../src/types';
import { defaultEvent, defaultContext } from './fixtures/fcContext';
import { sendRequest } from './fixtures/requestHelper';

const mediaType = 'Application/X-WWW-Form-Urlencoded; Charset="UTF-8"';
const fields = {
  field: 'a+b & c=例%',
  empty: '',
  x: ['a', 'b'],
  number: 0,
  flag: false,
  nil: null,
};
const expected = [
  ['field', fields.field],
  ['empty', ''],
  ['x', 'a'],
  ['x', 'b'],
  ['number', '0'],
  ['flag', 'false'],
  ['nil', ''],
];
const raw = 'x=a&empty=&x=b&field=a%20b%2b&same=a+b';
const formEvent = (body: unknown): ServerlessEvent => ({
  ...defaultEvent,
  path: '/form',
  httpMethod: 'POST',
  headers: { 'cOnTeNt-TyPe': mediaType, 'Content-Length': '1' },
  body,
});

describe.each([
  new AWSProvider(),
  new AliyunProvider(),
  new CloudflareProvider(),
  new TencentProvider(),
  new VolcengineProvider(),
])('normalized form: $name', (provider) => {
  it('encodes decoded scalar fields and repeated array values (FORM-OBJECT)', () => {
    const { request } = provider.createRequest(formEvent(fields));
    const bytes = request.body as Buffer;
    expect([...new URLSearchParams(bytes.toString())]).toEqual(expected);
    expect(request.headers['content-length']).toBe(String(bytes.length));
    expect(request.headers['content-type']).toBe(mediaType);
  });

  it.each([raw, Buffer.from(raw)])('preserves raw form bytes (FORM-RAW)', (body) => {
    const { request } = provider.createRequest(formEvent(body));
    expect(request.body).toEqual(Buffer.from(raw));
    expect(request.headers['content-length']).toBe(String(Buffer.byteLength(raw)));
  });
});

describe('Aliyun adapter with framework parsers (synthetic native ingress)', () => {
  const decoded = { field: fields.field, empty: '', x: ['a', 'b'] };
  const rawExpected = { x: ['a', 'b'], empty: '', field: 'a b+', same: 'a b' };
  const appExpress = express();
  appExpress.use(bodyParser.urlencoded({ extended: false }));
  appExpress.post('/form', (req, res) => res.json(req.body));
  const appKoa = new Koa();
  appKoa.use(koaBody({ urlencoded: true }));
  appKoa.use((ctx) => {
    ctx.body = ctx.request.body;
  });
  const appHono = new Hono();
  appHono.post('/form', async (ctx) => ctx.json(await ctx.req.parseBody({ all: true })));
  it.each([
    ['express', appExpress],
    ['koa', appKoa],
    ['hono', appHono],
  ])('%s recovers object fields and raw repeated fields', async (_name, app) => {
    const nativeForm = (body: unknown) => ({
      ...formEvent(body),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
    });
    const objectResponse = await sendRequest(app, nativeForm(decoded), defaultContext);
    expect(objectResponse.statusCode).toEqual(200);
    expect(JSON.parse(objectResponse.body)).toEqual(decoded);
    const rawResponse = await sendRequest(app, nativeForm(raw), defaultContext);
    expect(rawResponse.statusCode).toEqual(200);
    expect(JSON.parse(rawResponse.body)).toEqual(rawExpected);
  });
});

it('preserves the exact raw bytes from a native Cloudflare Request', async () => {
  const provider = new CloudflareProvider();
  const native = new Request('https://example.test/form', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: raw,
  });
  const normalized = await provider.normalizeEvent(native);
  expect(provider.createRequest(normalized).request.body).toEqual(Buffer.from(raw));
});

describe('form value and representation boundaries', () => {
  const provider = new AliyunProvider();
  it.each([
    { nested: { value: 'x' } },
    { nested: [['x']] },
    { value: undefined },
    { value: Infinity },
    { empty: [] },
    ['x'],
  ])('rejects unsupported form shape %p', (body) => {
    expect(() => provider.createRequest(formEvent(body))).toThrow(/form/i);
  });
  it('rejects non-UTF-8 reconstructed forms but preserves raw bytes', () => {
    const event = {
      ...formEvent(fields),
      headers: { 'content-type': 'application/x-www-form-urlencoded; charset=ISO-8859-1' },
    };
    expect(() => provider.createRequest(event)).toThrow(/charset/i);
    expect(provider.createRequest({ ...event, body: raw }).request.body).toEqual(Buffer.from(raw));
  });
  it('accepts a null-prototype object and an unspecified charset', () => {
    const form = Object.assign(Object.create(null), { field: 'a+b', empty: '' });
    const request = provider.createRequest({
      ...formEvent(form),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    }).request;
    expect(request.body).toEqual(Buffer.from('field=a%2Bb&empty='));
  });
  it('retains existing JSON, unspecified, unrelated and Base64 behavior', () => {
    const headerCases: Record<string, string>[] = [
      {},
      { 'content-type': 'application/json' },
      { 'content-type': 'text/plain' },
    ];
    for (const headers of headerCases) {
      expect(provider.createRequest({ ...formEvent(fields), headers }).request.body).toEqual(
        Buffer.from(JSON.stringify(fields)),
      );
    }
    expect(
      provider.createRequest({
        ...formEvent(Buffer.from(raw).toString('base64')),
        isBase64Encoded: true,
      }).request.body,
    ).toEqual(Buffer.from(raw));
  });
});
