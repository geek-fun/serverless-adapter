import type { ServerlessEvent } from '../types';

export class InvalidBodyError extends Error {
  constructor(
    readonly status: 400 | 415,
    message?: string,
  ) {
    super(message ?? (status === 415 ? 'Unsupported body representation' : 'Invalid request body'));
  }
}

const isPlainRecord = (value: object): boolean => {
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
};

const encodeForm = (body: object, parameters: string[]): Buffer => {
  for (const parameter of parameters) {
    if (
      /^\s*charset\b/i.test(parameter) &&
      !/^\s*charset\s*=\s*(?:"utf-?8"|utf-?8)\s*$/i.test(parameter)
    ) {
      throw new InvalidBodyError(415);
    }
  }
  if (!isPlainRecord(body)) throw new InvalidBodyError(400);

  const form = new URLSearchParams();
  for (const [name, field] of Object.entries(body)) {
    const values = Array.isArray(field) ? field : [field];
    if (!values.length) throw new InvalidBodyError(400);
    for (const value of values) {
      if (value === null) {
        form.append(name, '');
      } else if (
        typeof value === 'string' ||
        typeof value === 'boolean' ||
        Number.isFinite(value)
      ) {
        form.append(name, String(value));
      } else {
        throw new InvalidBodyError(400);
      }
    }
  }
  return Buffer.from(form.toString());
};

// Only parsed objects need reconstruction. Never parse or re-encode a raw form.
export const requestBody = (event: ServerlessEvent, contentType?: string): Buffer | undefined => {
  const { body, isBase64Encoded } = event;
  if (body == null || body === '') return undefined;
  if (Buffer.isBuffer(body)) return body;
  if (typeof body === 'string') return Buffer.from(body, isBase64Encoded ? 'base64' : 'utf8');
  if (typeof body !== 'object')
    throw new InvalidBodyError(400, `Unexpected event.body type: ${typeof body}`);

  const [mediaType, ...parameters] = (contentType ?? '').split(';');
  if (mediaType.trim().toLowerCase() === 'application/x-www-form-urlencoded') {
    if (isBase64Encoded) throw new InvalidBodyError(400);
    return encodeForm(body, parameters);
  }
  return Buffer.from(JSON.stringify(body));
};
