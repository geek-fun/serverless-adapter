import { Context, ServerlessEvent } from './types';
import ServerlessRequest from './serverlessRequest';
import url from 'node:url';
import { requestBody } from './common/body';

const requestRemoteAddress = (headers: Record<string, string>): string => {
  const forwardedFor = headers['x-forwarded-for'];
  if (forwardedFor) {
    return forwardedFor.split(',')[0].trim();
  }
  const realIp = headers['x-real-ip'];
  if (realIp) {
    return realIp.trim();
  }
  return '';
};

const requestHeaders = (event: ServerlessEvent) => {
  const initialHeader = {} as Record<string, string>;

  return Object.keys(event.headers ?? {}).reduce((headers, key) => {
    headers[key.toLowerCase()] = event.headers[key];
    return headers;
  }, initialHeader);
};

export const constructFrameworkContext: (
  rawEvent: Buffer,
  context: Context,
) => { request: ServerlessRequest } = (rawEvent) => {
  const event = JSON.parse(Buffer.from(rawEvent).toString()) as ServerlessEvent;
  const headers = requestHeaders(event);
  const body = requestBody(event, headers['content-type']);
  const remoteAddress = requestRemoteAddress(headers);

  const request = new ServerlessRequest({
    method: event.httpMethod,
    path: event.path,
    headers,
    body,
    remoteAddress,
    url: url.format({
      pathname: event.path,
      query: event.queryParameters,
    }),
    isBase64Encoded: event.isBase64Encoded,
  });

  return { request };
};
