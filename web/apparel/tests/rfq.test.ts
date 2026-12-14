/** RFQ contract gate; Bun stubs PostgREST, never contacts external storage or records real PII. */
import { afterEach, test, expect, mock, spyOn } from 'bun:test';
import { onRequestGet, onRequestPost } from '../functions/api/rfq';
import mailer from '../rfq-mailer';
import { rfqMailEndpoint, scheduleRfqNotification } from '../rfq-notification';
const id = '524f5000-0000-4000-8000-000000000001';
const env = { SUPABASE_URL: 'https://database.example.invalid', SUPABASE_SECRET_KEY: 'ci-private-placeholder' };
const valid = { name: 'CI Buyer', company: 'CI Example', email: 'buyer@example.invalid', message: 'Please quote a sample.', website: '' };
afterEach(() => mock.restore());

const availabilityRequest = new Request('https://example.invalid/api/rfq?availability=1', {
  headers: { 'CF-Connecting-IP': '192.0.2.1', Cookie: 'buyer=synthetic', Referer: 'https://example.invalid/contact/?private=1', Authorization: 'Bearer buyer' },
});
const availabilityEnv = { ...env, ASSETS: { fetch: () => Response.json({ required: false }) } };

test.each([false, true])('availability checks storage once with matching Turnstile policy (%s)', async (required) => {
  const assets = mock((_request: Request) => Response.json({ required }));
  const mail = mock(() => new Response(null));
  const waitUntil = mock(() => {});
  const upstream = spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, {
    headers: { 'Content-Range': '*/*', 'X-Private': 'private detail' },
  }));
  const response = await onRequestGet({
    request: availabilityRequest,
    env: { ...env, ASSETS: { fetch: assets }, TURNSTILE_SECRET_KEY: required ? 'synthetic' : '', RFQ_MAILER: { fetch: mail } },
    waitUntil,
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(response.headers.has('X-Private')).toBe(false);
  expect(await response.json()).toEqual({ available: true });
  expect(assets).toHaveBeenCalledTimes(1);
  expect(assets.mock.calls[0][0].url).toBe('https://example.invalid/rfq-policy.json');
  expect([...assets.mock.calls[0][0].headers]).toEqual([]);
  expect(upstream).toHaveBeenCalledTimes(1);
  const [input, init] = upstream.mock.calls[0];
  const probe = new Request(input, init);
  expect(probe.url).toBe(`${env.SUPABASE_URL}/rest/v1/apparel_rfq?select=id&id=is.null&limit=1`);
  expect(probe.method).toBe('HEAD');
  expect(probe.body).toBeNull();
  expect(probe.redirect).toBe('manual');
  expect(probe.cache).toBe('no-store');
  expect(Object.fromEntries(probe.headers)).toEqual({ apikey: env.SUPABASE_SECRET_KEY, authorization: `Bearer ${env.SUPABASE_SECRET_KEY}` });
  expect(mail).not.toHaveBeenCalled();
  expect(waitUntil).not.toHaveBeenCalled();
});

test.each([
  ['storage URL', { ...availabilityEnv, SUPABASE_URL: '' }],
  ['storage secret', { ...availabilityEnv, SUPABASE_SECRET_KEY: '' }],
  ['assets', env],
  ['policy fetch failure', { ...env, ASSETS: { fetch: () => { throw Error('private assets detail'); } } }],
  ['policy HTTP failure', { ...env, ASSETS: { fetch: () => new Response(null, { status: 404 }) } }],
  ['invalid policy', { ...env, ASSETS: { fetch: () => Response.json({ required: 'false' }) } }],
  ['Turnstile secret', { ...env, ASSETS: { fetch: () => Response.json({ required: true }) } }],
  ['Turnstile site configuration', { ...availabilityEnv, TURNSTILE_SECRET_KEY: 'synthetic' }],
] as const)('availability skips storage for missing or invalid %s', async (_label, bindings) => {
  const upstream = spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected fetch'));
  const response = await onRequestGet({ request: availabilityRequest, env: bindings });
  expect(response.status).toBe(503);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(await response.json()).toEqual({ available: false });
  expect(upstream).not.toHaveBeenCalled();
});

test.each(['', '?availability=0', '?availability=1&email=synthetic'])('GET %s skips the availability probe', async (query) => {
  const upstream = spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected fetch'));
  const assets = mock(availabilityEnv.ASSETS.fetch);
  const response = await onRequestGet({
    request: new Request(`https://example.invalid/api/rfq${query}`),
    env: { ...env, ASSETS: { fetch: assets } },
  });
  expect(response.status).toBe(404);
  expect(upstream).not.toHaveBeenCalled();
  expect(assets).not.toHaveBeenCalled();
});

test.each([204, 302, 401, 503])('availability returns only false on upstream %s', async (status) => {
  const upstream = spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, {
    status, headers: { Location: 'https://untrusted.example.invalid/', 'X-Private': 'private detail' },
  }));
  const response = await onRequestGet({ request: availabilityRequest, env: availabilityEnv });
  expect(response.status).toBe(503);
  expect(response.headers.has('Location')).toBe(false);
  expect(response.headers.has('X-Private')).toBe(false);
  expect(await response.json()).toEqual({ available: false });
  expect(upstream).toHaveBeenCalledTimes(1);
});

test('availability hides an upstream network failure', async () => {
  const upstream = spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('private network detail'));
  const response = await onRequestGet({ request: availabilityRequest, env: availabilityEnv });
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ available: false });
  expect(upstream).toHaveBeenCalledTimes(1);
});

test('the availability deadline aborts the storage request', async () => {
  const deadline = spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort(new DOMException('private timeout detail', 'TimeoutError')));
  const upstream = spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
    init?.signal?.throwIfAborted();
    return new Response(null);
  });
  const response = await onRequestGet({ request: availabilityRequest, env: availabilityEnv });
  expect(deadline).toHaveBeenCalledWith(2000);
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ available: false });
  expect(upstream).toHaveBeenCalledTimes(1);
});
function fixture(body: unknown, upstream: Response | Error = Response.json([{ id }], { status: 201 }), path = '/api/rfq') {
  const writes: Request[] = [];
  const pending: Promise<unknown>[] = [];
  spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    // Workers supports manual/follow, but throws before network I/O for redirect:error.
    if (init?.redirect === 'error') throw new TypeError('Unsupported redirect mode');
    const write = new Request(input, init);
    writes.push(write);
    if (upstream instanceof Error) throw upstream;
    return upstream;
  });
  const request = new Request(`https://example.invalid${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'User-Agent': 'CI RFQ gate' } });
  return { writes, pending, run: (bindings: Parameters<typeof onRequestPost>[0]['env'] = env) => onRequestPost({ request, env: bindings, waitUntil: (task: Promise<unknown>) => { pending.push(task); } }) };
}
test('a stored inquiry forwards the original form text separately to both staff inboxes', async () => {
  const message = '请报价 100 件。\n\n保留 <原文> 和换行。';
  const f = fixture({
    ...valid, first_name: '小明', last_name: '陈', quantity_note: '两款各 50 件',
    country: '中国', product_slug: 'crew-fleece-8900-32', message,
    source_page: '/contact?source=internal', to: 'outsider@example.invalid',
  });
  const accepted = spyOn(console, 'info').mockImplementation(() => {});
  const send = mock(async (_message: { from: string; to: string; subject: string; text: string }) => ({ messageId: 'ci-mail-id' }));
  let writesAtNotification = 0;
  const notify = mock(async (request: Request) => {
    writesAtNotification = f.writes.length;
    return mailer.fetch(request, { ...mailerEnv, RFQ_EMAIL: { send } });
  });
  expect((await f.run({ ...env, RFQ_MAILER: { fetch: notify } })).status).toBe(204);
  expect(f.pending).toHaveLength(1);
  await Promise.all(f.pending);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(writesAtNotification).toBe(1);
  expect(f.writes).toHaveLength(1);
  expect(notify.mock.calls[0][0].headers.has('Authorization')).toBe(false);
  expect(send.mock.calls.map(([mail]) => mail)).toEqual(recipients.map(to => ({
    from: 'inquiries@notify.sourcyowear.com', to, subject: 'Sourcyo 新询盘',
    text: `询盘编号：${id}\n\n名：小明\n姓：陈\n公司：${valid.company}\n邮箱：${valid.email}\n国家/地区：中国\n商品：crew-fleece-8900-32\n款式与数量：两款各 50 件\n\n项目详情：\n${message}`,
  })));
  expect(accepted.mock.calls).toEqual(Array(2).fill(['rfq_notification_accepted', { inquiryId: id, messageId: 'ci-mail-id' }]));
});
test('the honeypot and missing storage receipt schedule no staff notification', async () => {
  const notify = mock(async () => new Response(null, { status: 204 }));
  const noticeEnv = { ...env, RFQ_MAILER: { fetch: notify } };
  const blocked = fixture({ ...valid, website: 'bot' });
  expect((await blocked.run(noticeEnv)).status).toBe(204);
  expect(blocked.writes).toHaveLength(0);
  expect(blocked.pending).toHaveLength(0);

  const rejected = fixture(valid, Response.json([{ id: 'invalid-id' }], { status: 201 }));
  expect((await rejected.run(noticeEnv)).status).toBe(503);
  expect(rejected.writes).toHaveLength(1);
  expect(rejected.pending).toHaveLength(0);
  expect(notify).not.toHaveBeenCalled();
});
for (const mail of [new Error('private provider detail'), new Response(null, { status: 502 })]) {
  test(`notification ${mail instanceof Error ? 'transport failure' : 'mailer failure'} preserves the inquiry receipt`, async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    const f = fixture(valid);
    const response = await f.run({ ...env, RFQ_MAILER: { fetch: async () => { if (mail instanceof Error) throw mail; return mail; } } });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    await Promise.all(f.pending);
    expect(f.writes).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).toContain(id);
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/private provider detail|example\.invalid|synthetic-send-only-token/);
  });
}
test('a missing or rejected scheduler does not invoke the mailer', async () => {
  const notify = mock(async () => new Response(null, { status: 204 }));
  const bindings = { ...env, RFQ_MAILER: { fetch: notify } };
  spyOn(console, 'warn').mockImplementation(() => {});
  scheduleRfqNotification(bindings, id, valid.message);
  scheduleRfqNotification(bindings, id, valid.message, () => { throw Error('scheduler unavailable'); });
  await Promise.resolve();
  expect(notify).not.toHaveBeenCalled();
});

const recipients = ['ops@example.invalid', 'sales@example.invalid'];
const mailerEnv = { RFQ_EMAIL_RECIPIENTS: recipients.join(','), SUPABASE_PROJECT_REF: 'abcdefghijklmnopqrst' };
const mailRequest = (body: object = { inquiryId: id }) => new Request(rfqMailEndpoint, { method: 'POST', body: JSON.stringify(body) });

test('a previous Pages deployment can still send the original ID-only notice during rollout or rollback', async () => {
  const accepted = spyOn(console, 'info').mockImplementation(() => {});
  const send = mock(async (_message: { from: string; to: string; text: string }) => ({ messageId: 'ci-mail-id' }));
  const response = await mailer.fetch(mailRequest(), { ...mailerEnv, RFQ_EMAIL: { send } });
  expect(response.status).toBe(204);
  expect(send.mock.calls.map(([message]) => message.to)).toEqual(recipients);
  for (const [mail] of send.mock.calls) {
    expect(mail.from).toBe('inquiries@notify.sourcyowear.com');
    expect(mail.text).toContain(id);
    expect(mail.text).toContain(`https://supabase.com/dashboard/project/${mailerEnv.SUPABASE_PROJECT_REF}/editor`);
    expect(JSON.stringify(mail)).not.toContain(valid.email);
  }
  expect(accepted).toHaveBeenCalledTimes(2);
});

test('private mailer rejects untrusted fields and duplicate recipient configuration before sending', async () => {
  const send = mock(async () => ({ messageId: 'ci-mail-id' }));
  const bindings = { ...mailerEnv, RFQ_EMAIL: { send } };
  expect((await mailer.fetch(new Request(rfqMailEndpoint), bindings)).status).toBe(404);
  expect((await mailer.fetch(mailRequest({ inquiryId: 'bad-id' }), bindings)).status).toBe(400);
  expect((await mailer.fetch(mailRequest({ inquiryId: id, text: valid.message, to: valid.email }), bindings)).status).toBe(400);
  for (const text of [null, '  ', 'x'.repeat(4097), { message: valid.message }]) {
    expect((await mailer.fetch(mailRequest({ inquiryId: id, text }), bindings)).status).toBe(400);
  }
  expect((await mailer.fetch(mailRequest(), { ...bindings, RFQ_EMAIL_RECIPIENTS: [recipients[0], recipients[0]].join(',') })).status).toBe(503);
  expect(send).not.toHaveBeenCalled();
});

test('partial delivery does not skip the other destination or log the rejected address', async () => {
  const accepted = spyOn(console, 'info').mockImplementation(() => {});
  const warn = spyOn(console, 'warn').mockImplementation(() => {});
  const send = mock(async ({ to }: { to: string }) => {
    if (to === recipients[0]) throw Error(`provider rejected ${to}`);
    return { messageId: 'ci-accepted-id' };
  });
  const response = await mailer.fetch(mailRequest({ inquiryId: id, text: valid.message }), { ...mailerEnv, RFQ_EMAIL: { send } });
  expect(response.status).toBe(502);
  expect(send).toHaveBeenCalledTimes(2);
  expect(accepted).toHaveBeenCalledWith('rfq_notification_accepted', { inquiryId: id, messageId: 'ci-accepted-id' });
  expect(warn).toHaveBeenCalledWith('rfq_notification_not_fully_accepted', { inquiryId: id });
  expect(JSON.stringify([...warn.mock.calls, ...accepted.mock.calls])).not.toContain(recipients[0]);
});

test('mailer deployment has no public route and restricts mail sender and destinations', async () => {
  const config = await Bun.file(new URL('../wrangler.rfq-mailer.json', import.meta.url)).json();
  expect(config.workers_dev).toBe(false);
  expect(config.preview_urls).toBe(false);
  expect(config.routes).toBeUndefined();
  expect(config.send_email).toEqual([{ name: 'RFQ_EMAIL', allowed_sender_addresses: ['inquiries@notify.sourcyowear.com'], allowed_destination_addresses: recipients }]);
});
test('valid RFQ inserts validated fields through private PostgREST and returns the DB id', async () => {
  const f = fixture({ ...valid, country: 'Test', product_slug: 'crew-fleece-8900-32', quantity_note: 'Sample request', source_page: '/contact', id: 'untrusted', created_at: 'untrusted', unknown: 'discard' });
  const response = await f.run();
  expect(response.status).toBe(204); expect(await response.text()).toBe('');
  expect(f.writes).toHaveLength(1);
  const write = f.writes[0];
  expect(write.url).toBe(`${env.SUPABASE_URL}/rest/v1/apparel_rfq`);
  expect(write.method).toBe('POST');
  expect(write.redirect).toBe('manual');
  expect(write.headers.get('apikey')).toBe(env.SUPABASE_SECRET_KEY);
  expect(write.headers.get('Authorization')).toBe(`Bearer ${env.SUPABASE_SECRET_KEY}`);
  expect(write.headers.get('Prefer')).toBe('return=representation');
  expect(write.headers.get('Content-Type')).toBe('application/json');
  expect(await write.json()).toEqual({ name: valid.name, company: valid.company, email: valid.email, message: valid.message, country: 'Test', product_slug: 'crew-fleece-8900-32', quantity_note: 'Sample request', source_page: '/contact', user_agent: 'CI RFQ gate', locale: null });
  expect(response.headers.get('Cache-Control')).toBe('no-store');
});
for (const [field, value] of Object.entries({ name: 'n'.repeat(101), company: 'c'.repeat(151), email: 'invalid', message: 'm'.repeat(2001), country: 'c'.repeat(81), product_slug: 'p'.repeat(121), quantity_note: 'q'.repeat(201), source_page: 's'.repeat(301) })) {
  test(`invalid ${field} returns field error without a write`, async () => {
    const f = fixture({ ...valid, [field]: value }); const r = await f.run();
    expect(r.status).toBe(400); expect((await r.json()).errors[field]).toBeTruthy(); expect(f.writes).toHaveLength(0);
  });
}
for (const body of [null, [], { ...valid, name: 42 }, { ...valid, email: 'a'.repeat(250) + '@x.com' }, { ...valid, message: '' }, { ...valid, country: {} }, { ...valid, website: 42 }]) {
  test(`reject malformed input ${JSON.stringify(body).slice(0, 30)}`, async () => { const f = fixture(body); expect((await f.run()).status).toBe(400); expect(f.writes).toHaveLength(0); });
}
test('honeypot looks successful and makes no PostgREST call', async () => { const f = fixture({ ...valid, website: 'bot' }); expect((await f.run()).status).toBe(204); expect(f.writes).toHaveLength(0); });
for (const upstream of [new Error('network'), new Response(null, { status: 302, headers: { Location: 'https://untrusted.example.invalid/' } }), Response.json({ error: 'private upstream details' }, { status: 403 }), Response.json([], { status: 201 }), Response.json([{ id: 'bad-id' }], { status: 201 }), new Response('not JSON', { status: 201 })]) {
  test(`storage failure or missing DB receipt does not acknowledge success (${upstream instanceof Error ? 'network' : upstream.status})`, async () => {
    const response = await fixture(valid, upstream).run(); expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'error.storage' });
  });
}
test('missing private configuration makes no request', async () => {
  const f = fixture(valid); expect((await f.run({ ...env, SUPABASE_SECRET_KEY: '' })).status).toBe(503); expect(f.writes).toHaveLength(0);
});
for (const [locale, path, expected] of [['zh', '/api/rfq', 'zh'], ['es', '/api/rfq', 'es'], [undefined, '/ar/api/rfq', 'ar'], ['de', '/es/api/rfq', 'de'], ['xx', '/es/api/rfq', null], [42, '/api/rfq', null], ['', '/api/rfq', null]] as const) {
  test(`locale ${locale} at ${path} stores ${expected} without changing validation`, async () => {
    const f = fixture({ ...valid, locale }, undefined, path);
    expect((await f.run()).status).toBe(204);
    expect((await f.writes[0].json()).locale).toBe(expected);
  });
}
test('validation returns a stable message key, not English prose', async () => {
  const f = fixture({ ...valid, email: 'bad', locale: 'es' });
  expect((await (await f.run()).json()).errors.email).toBe('error.email');
  expect(f.writes).toHaveLength(0);
});
test('storage deadline is 10s, abort failure stays private and logs no payload', async () => {
  const deadline = spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
  const logs = ['log', 'warn', 'error', 'info', 'debug'].map(method => spyOn(console, method as 'log').mockImplementation(() => {}));
  const f = fixture(valid, new DOMException('private payload ci@example.invalid', 'TimeoutError'));
  const response = await f.run();
  expect(deadline).toHaveBeenCalledWith(10000);
  expect(f.writes[0].signal.aborted).toBe(true);
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: 'error.storage' });
  for (const log of logs) expect(log).not.toHaveBeenCalled();
});

test('static RLS and client privacy boundary', async () => {
  const sql = await Bun.file(new URL('../../../deploy/supabase/apparel_rfq.sql', import.meta.url)).text();
  expect(sql).toMatch(/alter table public.apparel_rfq enable row level security/i);
  expect(sql).not.toMatch(/create policy/i);
  const component = await Bun.file(new URL('../src/components/RFQ.astro', import.meta.url)).text();
  expect(component).not.toMatch(/SUPABASE_|service_role|console\.(log|warn|error|info|debug)/);
  const server = await Bun.file(new URL('../functions/api/rfq.ts', import.meta.url)).text();
  expect(server).not.toMatch(/console\.(log|warn|error|info|debug)/);

});

test('frozen RFQ accepts split names and required style/quantity, preserving legacy name for storage', async () => {
  const f = fixture({ first_name: ' Alex ', last_name: ' Morgan ', email: valid.email, company: valid.company, quantity_note: '100 pieces', message: valid.message });
  expect((await f.run()).status).toBe(204);
  const row = await f.writes[0].json();
  expect(row.first_name).toBe('Alex'); expect(row.last_name).toBe('Morgan');
  expect(row.name).toBe('Alex Morgan'); expect(row.quantity_note).toBe('100 pieces');
});
for (const field of ['first_name', 'last_name', 'quantity_note']) test(`frozen RFQ rejects missing ${field}`, async () => {
  const f = fixture({ first_name: 'Alex', last_name: 'Morgan', quantity_note: '100 pieces', email: valid.email, company: valid.company, message: valid.message, [field]: '' });
  expect((await f.run()).status).toBe(400); expect((await Promise.resolve(f.writes)).length).toBe(0);
});
