/** RFQ contract gate; Bun stubs PostgREST, never contacts external storage or records real PII. */
import { afterEach, test, expect, mock, spyOn } from 'bun:test';
import { onRequestPost } from '../functions/api/rfq';
const id = '524f5000-0000-4000-8000-000000000001';
const env = { SUPABASE_URL: 'https://database.example.invalid', SUPABASE_SECRET_KEY: 'ci-private-placeholder' };
const noticeEnv = { ...env, RFQ_EMAIL_ACCOUNT_ID: 'a'.repeat(32), RFQ_EMAIL_API_TOKEN: 'synthetic-send-only-token', RFQ_EMAIL_RECIPIENTS: 'ops@example.invalid, sales@example.invalid' };
const valid = { name: 'CI Buyer', company: 'CI Example', email: 'buyer@example.invalid', message: 'Please quote a sample.', website: '' };
afterEach(() => mock.restore());
function fixture(body: unknown, upstream: Response | Error = Response.json([{ id }], { status: 201 }), path = '/api/rfq', notify?: Response | Error) {
  const writes: Request[] = [];
  const pending: Promise<unknown>[] = [];
  spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    // Workers supports manual/follow, but throws before network I/O for redirect:error.
    if (init?.redirect === 'error') throw new TypeError('Unsupported redirect mode');
    const write = new Request(input, init);
    writes.push(write);
    const response = write.url.startsWith('https://api.cloudflare.com/') && notify ? notify : upstream;
    if (response instanceof Error) throw response;
    return response;
  });
  const request = new Request(`https://example.invalid${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'User-Agent': 'CI RFQ gate' } });
  return { writes, pending, run: (bindings: typeof env & Partial<typeof noticeEnv> = env) => onRequestPost({ request, env: bindings, waitUntil: (task: Promise<unknown>) => { pending.push(task); } }) };
}
test('an acknowledged inquiry schedules one staff notification without buyer data', async () => {
  const accepted = spyOn(console, 'info').mockImplementation(() => {});
  const f = fixture(valid, undefined, undefined, Response.json({ success: true, result: { message_id: 'ci-mail-id', delivered: ['ops@example.invalid'], queued: ['sales@example.invalid'] } }));
  expect((await f.run(noticeEnv)).status).toBe(204);
  expect(f.pending).toHaveLength(1);
  await Promise.all(f.pending);
  expect(f.writes).toHaveLength(2);
  expect(f.writes[0].url).toBe(`${env.SUPABASE_URL}/rest/v1/apparel_rfq`);
  const mail = f.writes[1];
  expect(mail.url).toBe(`https://api.cloudflare.com/client/v4/accounts/${noticeEnv.RFQ_EMAIL_ACCOUNT_ID}/email/sending/send`);
  expect(mail.headers.get('Authorization')).toBe(`Bearer ${noticeEnv.RFQ_EMAIL_API_TOKEN}`);
  expect(mail.redirect).toBe('manual');
  const body = await mail.json();
  expect(body.from).toBe('inquiries@notify.sourcyowear.com');
  expect(body.to).toEqual(['ops@example.invalid', 'sales@example.invalid']);
  expect(body.text).toContain(id);
  for (const value of [valid.name, valid.company, valid.email, valid.message, env.SUPABASE_SECRET_KEY]) expect(JSON.stringify(body)).not.toContain(value);
  expect(accepted).toHaveBeenCalledWith('rfq_notification_accepted', { inquiryId: id, messageId: 'ci-mail-id' });
});
test('the honeypot and missing storage receipt schedule no staff notification', async () => {
  const blocked = fixture({ ...valid, website: 'bot' });
  expect((await blocked.run(noticeEnv)).status).toBe(204);
  expect(blocked.writes).toHaveLength(0);
  expect(blocked.pending).toHaveLength(0);

  const rejected = fixture(valid, Response.json([{ id: 'invalid-id' }], { status: 201 }));
  expect((await rejected.run(noticeEnv)).status).toBe(503);
  expect(rejected.writes).toHaveLength(1);
  expect(rejected.pending).toHaveLength(0);
});
for (const mail of [new Error('private provider detail'), Response.json({ success: true, result: { message_id: 'ci-mail-id', delivered: ['ops@example.invalid'], queued: [] } })]) {
  test(`notification ${mail instanceof Error ? 'transport failure' : 'partial acceptance'} preserves the inquiry receipt`, async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    const f = fixture(valid, undefined, undefined, mail);
    const response = await f.run(noticeEnv);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    await Promise.all(f.pending);
    expect(f.writes).toHaveLength(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).toContain(id);
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/private provider detail|example\.invalid|synthetic-send-only-token/);
  });
}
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
