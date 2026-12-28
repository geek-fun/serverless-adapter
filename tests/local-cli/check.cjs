// Opt-in integration with a separately installed SI CLI. No cloud operations.
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const cliRoot = path.resolve(process.argv[2] || 'node_modules/@geek-fun/serverlessinsight');
const cli = require(path.join(cliRoot, 'package.json'));
const adapterRoot = process.argv[3]
  ? path.resolve(process.argv[3])
  : path.resolve(__dirname, '../..');
const pkg = require(path.join(adapterRoot, 'package.json'));
const manifest = require(path.join(adapterRoot, 'fixtures/local-v1.json'));
const results = [];
const regions = { aliyun: 'cn-hangzhou', tencent: 'ap-guangzhou', volcengine: 'cn-beijing' };

async function freePort() {
  const listener = net.createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  return port;
}

async function check({ provider, runtime, id }, home) {
  const port = await freePort();
  const base = 'http://127.0.0.1:' + port;
  const functions = {};
  const targets = [['direct', 'control']];
  for (const framework of ['express', 'koa', 'hono']) {
    for (const selection of manifest.selection) targets.push([framework, selection]);
  }
  const timerFile = path.join(home, provider + '.jsonl');
  for (const [framework, selection] of targets) {
    const key = framework + '_' + selection;
    const timer =
      key === 'hono_auto'
        ? [
            {
              name: 'billing',
              cron: provider === 'volcengine' ? '@every 1m' : '@every 3s',
              payload: '{"job":"reconcile"}',
            },
          ]
        : undefined;
    functions[key] = {
      name: 'probe-' + key.replace('_', '-'),
      timeout: 15,
      memory: 512,
      code: {
        runtime,
        path: '.',
        handler: framework === 'direct' ? 'index.direct' : 'index.handler',
      },
      environment: {
        ADAPTER: adapterRoot,
        FRAMEWORK: framework,
        PROVIDER: selection === 'auto' ? 'auto' : provider,
        TIMER_FILE: timerFile,
      },
      triggers: { timer, ...(provider === 'volcengine' ? {} : { http: { auth_type: 'public' } }) },
    };
  }

  const region = regions[provider];
  const file = path.join(home, 'service.yml');
  fs.writeFileSync(
    file,
    JSON.stringify({
      version: '0.1.0',
      app: 'orders',
      service: 'probe',
      provider: { name: provider, region },
      functions,
    }),
  );
  const child = spawn(process.execPath, [path.join(cliRoot, cli.bin.si), 'local', '-f', file], {
    cwd: home,
    env: {
      HOME: home,
      USERPROFILE: home,
      PATH: process.env.PATH,
      SI_LOCALSTACK_SERVER_PORT: String(port),
    },
    stdio: 'ignore',
  });
  const closed = once(child, 'close');
  const metadata = { provider, region, runtime };
  try {
    const deadline = Date.now() + 40000;
    while (true) {
      if (child.exitCode !== null || Date.now() > deadline)
        throw new Error(provider + ' Local startup failed');
      try {
        const res = await fetch(base + '/__ready', { signal: AbortSignal.timeout(500) });
        await res.body?.cancel();
        break;
      } catch {
        await delay(100);
      }
    }

    for (const [framework, selection] of targets) {
      const key = framework + '_' + selection;
      for (const [order, status, body] of [
        [42, 201, 'ORDER 42'],
        [0, 409, 'UNAVAILABLE'],
      ]) {
        const response = await fetch(base + '/si_functions/' + key + '/orders', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: order }),
          signal: AbortSignal.timeout(20000),
        });
        const matches = (await response.text()) === body;
        results.push({
          ...metadata,
          caseId: id,
          framework,
          selection,
          expectedStatus: status,
          actualStatus: response.status,
          bodyMatches: matches,
          pass: response.status === status && matches,
        });
      }
    }
    const deadlineTimer = Date.now() + 75000;
    while (!fs.existsSync(timerFile) && Date.now() < deadlineTimer) await delay(100);
    const runs = fs.existsSync(timerFile)
      ? fs
          .readFileSync(timerFile, 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
      : [];
    const pass =
      runs.length > 0 &&
      runs.every(
        (row) =>
          row.provider === provider && row.triggerName === 'billing' && row.job === 'reconcile',
      );
    results.push({
      ...metadata,
      caseId: provider + '.timer',
      framework: 'hono',
      selection: 'auto',
      pass,
    });
  } finally {
    if (child.exitCode === null) child.kill();
    const force = setTimeout(() => child.kill('SIGKILL'), 3000);
    try {
      await closed;
    } finally {
      clearTimeout(force);
    }
  }
}

async function main() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'adapter-local-'));
  try {
    fs.writeFileSync(
      path.join(home, 'index.js'),
      'module.exports=require(' + JSON.stringify(require.resolve('./app.cjs')) + ');',
    );
    // The current CLI emits gateway-style FC events. FC3 built-in HTTP has an independent fixture.
    for (const sample of manifest.http.filter((row) => row.trigger !== 'fc3-http'))
      await check(sample, home);
    if (results.length !== 45) throw new Error('Incomplete Local v1 matrix');
    console.log(
      JSON.stringify(
        {
          schemaVersion: manifest.schemaVersion,
          measuredAt: new Date().toISOString(),
          adapterSource: process.argv[3] ? 'installed' : 'workspace',
          frameworks: {
            express: require('express5/package.json').version,
            koa: require('koa3/package.json').version,
            hono: JSON.parse(
              fs.readFileSync(
                path.resolve(require.resolve('hono'), '../../../package.json'),
                'utf8',
              ),
            ).version,
          },
          evidence: 'local-cli',
          node: process.version,
          cli: cli.version,
          adapter: pkg.version,
          results,
        },
        null,
        2,
      ),
    );
    if (results.some((row) => !row.pass)) process.exitCode = 1;
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 2;
});
