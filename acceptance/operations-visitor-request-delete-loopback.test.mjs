// Удаление выданной заявки посетителя (DeleteIssuedVisitorRequest): штатный stdio и инертный макет TLS, без запуска других операций над заявками.
import test from 'node:test';
import { isDeepStrictEqual as same } from 'node:util';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { SERVER_FILE, call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.mjs';
import { baseReply, closeReply, openReply, xmlReply } from '../test/helpers/integ-samples.mjs';
import { request } from '../test/helpers/expected-xml.mjs';
import { ROUTE, withSoapFixture } from '../test/helpers/soap-fixture.mjs';
import { validateJson } from '../src/kernel/schema.mjs';

const name = 'DeleteIssuedVisitorRequest';
const guard = new URL('./helpers/visitor-request-delete-loopback-only.mjs', import.meta.url);
const flags = [`--allow-fs-read=${fileURLToPath(guard)}`, `--import=${guard.href}`];
const zero = { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 };
const budget = { maxIssues: 16, maxDepth: 64, maxSteps: 100_000 };
const safe = condition => { if (!condition) throw new Error('Сравнение не прошло'); };
const variants = [
  { version: '1.1', label: 'базовая пара, singleton, внутренний S1, нулевой GUID', outcome: 'success', useZero: true },
  { version: '1.2', label: 'базовая пара, singleton, внутренний S1', outcome: 'success' },
  { version: '1.2', label: 'отдельная проверка, явная ссылка S1 из этого процесса', outcome: 'success', explicit: true },
  { version: '1.1', label: 'отказ службы, допустимое сообщение', outcome: 'rejected' },
  { version: '1.1', label: 'отказ службы, сообщение скрыто настройкой', outcome: 'rejected', hide: true },
  { version: '1.1', label: 'пропуск результата, исход неизвестен', outcome: 'absent' },
  { version: '1.1', label: 'неверный GUID, отказ до сети', outcome: 'invalid' },
];

function views(frame, error) {
  safe(same(Object.keys(frame).sort(), ['id', 'jsonrpc', 'result']));
  const result = frame.result;
  safe(same(Object.keys(result).sort(), error ? ['content', 'isError', 'structuredContent'] : ['content', 'structuredContent']));
  if (error) safe(result.isError === true);
  const [text] = result.content;
  safe(Array.isArray(result.content) && result.content.length === 1 && text.type === 'text'
    && same(Object.keys(text).sort(), ['text', 'type']) && same(JSON.parse(text.text), result.structuredContent));
  return result.structuredContent;
}

for (const { version, label, outcome, explicit = false, hide = false, useZero = false } of variants) {
  test(`visitor-request-delete / ${name} / SOAP ${version} / ${label}`, async t => {
    const r = { stage: 'setup', list: 0, pre: '-', calls: 0, target: 0, auxiliary: 0, tcp: 0, tls: 0, posts: 0,
      unexpected: 0, oversize: 0, attempts: '-', exit: '-', wire: 0, views: 0 };
    try {
      safe(process.version === 'v26.14.0' && process.env.REQUIRE_LOOPBACK_TLS === '1');
      const invalid = outcome === 'invalid';
      const [username, password, domain, key, notice] = Array.from({ length: 5 }, () => randomUUID());
      const requestID = useZero ? ['0'.repeat(8), '0'.repeat(4), '0'.repeat(4), '0'.repeat(4), '0'.repeat(12)].join('-')
        : randomUUID().toUpperCase();
      const want = invalid ? [] : [
        ['OpenSession', [['domain', domain], ['userName', username], ['password', password]]],
        [name, [['sessionID', key], ['requestID', requestID]]],
        ...(!explicit ? [['CloseSession', [['sessionID', key]]]] : []),
      ];
      const reply = outcome === 'success' ? baseReply(version, name)
        : outcome === 'rejected' ? baseReply(version, name, -1, notice) : xmlReply(name, '', version);
      const replies = invalid ? [] : [openReply(version, key), reply, ...(!explicit ? [closeReply(version)] : [])];
      await withSoapFixture({ version, protocol: 'https', maxPostBytes: 8192, replies }, async fx => {
        const url = new URL(fx.endpoint);
        safe(url.protocol === 'https:' && url.hostname === '127.0.0.1' && url.port === String(fx.port)
          && url.pathname === ROUTE && !url.search && !url.hash && Boolean(fx.caFile));
        const published = explicit ? [name, 'OpenSession'] : [name];
        const args = ['--catalog=2026.09', `--allow-rule=name:${published.join(',')}`, `--soap=${version}`, `--endpoint=${fx.endpoint}`,
          `--internal-session=${explicit ? 'deny' : 'allow'}`, ...(explicit ? [] : [`--domain=${domain}`]),
          `--username=${username}`, `--password=${password}`, `--service-messages=${hide ? 'hide' : 'show'}`];
        let frame, schema;
        try {
          r.stage = 'listing';
          const run = await runKernelStdio({ args, cert: fx.caFile, script: SERVER_FILE, flags, timeoutMs: 12000,
            forbidden: [username, password, key, key.replaceAll('-', ''), ...(hide ? [notice] : [])],
            env: { PN3_TEST_LOOPBACK_PORT: url.port, PN3_TEST_CONNECT_LIMIT: String(want.length) }, exchange: async io => {
              const tools = await listAllTools(io);
              safe(same(tools.map(x => x.name).sort(), published));
              const tool = tools.find(x => x.name === name);
              safe(same(Object.keys(tool.inputSchema.properties).sort(), ['requestID', 'sessionRef'])
                && same(tool.inputSchema.required, ['requestID']) && tool.inputSchema.additionalProperties === false
                && tool.annotations.destructiveHint === true && tool.annotations.idempotentHint === false
                && tool.annotations.readOnlyHint === false && tool.annotations.openWorldHint === true);
              r.list = 1;
              r.stage = 'pre-call';
              safe(same(fx.counters(), zero) && io.attemptsSoFar() === 0);
              r.pre = '0/0/0';
              schema = tool.outputSchema;
              let sessionRef;
              if (explicit) {
                r.stage = 'open';
                io.send(call(100, 'OpenSession', { domain }));
                sessionRef = views(await io.read(100), false).data?.Value?.sessionRef;
                safe(typeof sessionRef === 'string' && /^ses_[A-Za-z0-9_-]{20,}$/u.test(sessionRef));
                safe(same(fx.counters(), { ...zero, tcp: 1, tls: 1, posts: 1 }));
              }
              r.stage = 'target';
              r.calls++;
              io.send(call(101, name, { requestID: invalid ? 'not-a-guid' : requestID, ...(explicit ? { sessionRef } : {}) }));
              frame = await io.read(101);
              r.stage = 'child-exit';
            } });
          r.attempts = run.observer.attempts;
          r.exit = run.code;
          safe(run.code === 0 && run.stderr === '' && r.attempts === want.length);
        } finally {
          Object.assign(r, fx.counters());
          r.target = fx.posts.filter(post => post.body.includes(Buffer.from(`<${name} `))).length;
          r.auxiliary = r.posts - r.target;
        }
        r.stage = 'wire';
        safe(same(fx.counters(), { ...zero, tcp: want.length, tls: want.length, posts: want.length })
          && r.target === (invalid ? 0 : 1));
        for (const [i, [method, fields]] of want.entries()) {
          const post = fx.posts[i];
          const action = `http://parsec.ru/Parsec3IntergationService/${method}`;
          safe(post.method === 'POST' && post.url === ROUTE && post.headers.host === url.host
            && post.body.equals(Buffer.from(request({ version, method, fields }), 'utf8'))
            && same([post.headers['content-type'], post.headers.soapaction ?? null], version === '1.1'
              ? ['text/xml; charset=utf-8', `"${action}"`]
              : [`application/soap+xml; charset=utf-8; action="${action}"`, null]));
        }
        r.wire = 1;
        r.stage = 'projection';
        const p = views(frame, outcome !== 'success');
        const close = explicit ? {} : { close: 'closed' };
        if (outcome === 'success') {
          safe(same(p, { operation: name, data: { Result: 0 }, mcp: close }));
        } else if (outcome === 'rejected') {
          const { warnings, ...mcp } = p.mcp;
          safe(p.operation === name && same(p.data, { Result: -1, ...(hide ? {} : { ErrorMessage: notice }) })
            && same(mcp, { ...close, outcome: 'rejected' }) && warnings === undefined);
        } else if (outcome === 'absent') {
          const { warnings, ...mcp } = p.mcp;
          safe(p.operation === name && !Object.hasOwn(p, 'data') && same(mcp, { ...close, dataState: 'absent', outcome: 'unknown' })
            && same(warnings?.map(w => w.code), ['receipt_absent']));
        } else {
          safe(same(Object.keys(p), ['error']) && same([p.error.code, p.error.phase, p.error.outcome, p.error.closeState],
            ['invalid_arguments', 'validate', 'not_sent', 'not_attempted']));
        }
        safe(validateJson(schema, p, budget).length === 0);
        r.views = 1;
      });
      r.stage = 'done';
    } catch {
      throw new Error('visitor-request-delete: расхождение, см. безопасную фазу и счётчики');
    } finally {
      t.diagnostic(`receipt: ${Object.entries(r).map(([field, value]) => `${field}=${value}`).join('; ')}`);
    }
  });
}
