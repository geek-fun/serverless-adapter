// Executed by the CLI worker. The control handler reads the event directly,
// without using the Adapter's provider detection or normalization code.
const { appendFileSync } = require('node:fs');

const outcome = (id) => (id === 42 ? [201, 'ORDER 42'] : [409, 'UNAVAILABLE']);

exports.direct = async (input) => {
  const event = Buffer.isBuffer(input) ? JSON.parse(input.toString()) : input;
  if (event.httpMethod !== 'POST' || event.path !== '/orders') {
    return { statusCode: 404, headers: {}, body: 'WRONG ROUTE' };
  }
  const [statusCode, body] = outcome(JSON.parse(event.body).id);
  return { statusCode, body, headers: {} };
};

function createApp(framework) {
  if (framework === 'express') {
    const express = require('express5');
    const app = express();
    app.get('/', (_req, res) => res.send('INDEX'));
    app.post('/orders', express.json(), (req, res) => {
      const [status, body] = outcome(req.body.id);
      res.status(status).send(body);
    });
    return app;
  }
  if (framework === 'koa') {
    const Koa = require('koa3');
    const app = new Koa();
    app.use(require('koa-body').koaBody());
    app.use((ctx) => {
      if (ctx.method === 'GET' && ctx.path === '/') ctx.body = 'INDEX';
      if (ctx.method === 'POST' && ctx.path === '/orders') {
        [ctx.status, ctx.body] = outcome(ctx.request.body.id);
      }
    });
    return app;
  }
  const { Hono } = require('hono');
  const app = new Hono();
  app.get('/', (c) => c.text('INDEX'));
  app.post('/orders', async (c) => {
    const [status, body] = outcome((await c.req.json()).id);
    return c.text(body, status);
  });
  return app;
}

exports.handler = async (event, context) => {
  const { ADAPTER, FRAMEWORK, PROVIDER, TIMER_FILE } = process.env;
  const adapt = require(ADAPTER).default;
  const invoke = adapt({
    provider: PROVIDER === 'auto' ? undefined : PROVIDER,
    events: {
      http: createApp(FRAMEWORK),
      timer: ({ provider, triggerName, payload }) => {
        appendFileSync(
          TIMER_FILE,
          JSON.stringify({ provider, triggerName, job: payload.job }) + '\n',
        );
      },
    },
  });
  return invoke(event, context);
};
