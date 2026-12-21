// Two people, two devices, one Secret Match, against a local Supabase.
import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createClient } from '@supabase/supabase-js';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const env = JSON.parse(execSync('npx supabase status -o json', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().match(/\{[\s\S]*\}/)[0]);
const url = env.API_URL, port = 4179, site = `http://localhost:${port}`;
assert.match(new URL(url).hostname, /^(127\.0\.0\.1|localhost)$/, 'refusing to run against a real project');
const admin = createClient(url, env.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const step = (s) => console.log('ok  ', s);

// Start with two empty seats and one invite link, as on the first night.
const { data: { users } } = await admin.auth.admin.listUsers();
for (const u of users.filter((u) => /@(example\.test|midnight-club\.invalid)$/.test(u.email))) await admin.auth.admin.deleteUser(u.id);
const invite = randomUUID();
await admin.from('invite').delete().not('code_hash', 'is', null);
assert.ifError((await admin.from('invite').insert({ code_hash: createHash('sha256').update(invite).digest('hex') })).error);
// A small pretend TMDB: 120 films, each a neighbour of the next few. House films keep their real numbers.
const house = [146233, 274, 244786, 389, 11423, 629, 120467, 77338, 354912, 10681], poster = '/uhviyknTT5cEQXbn6vWIqfM4vGm.jpg';
const G = [['Thriller', 53], ['Drama', 18], ['Comedy', 35], ['Animation', 16]];
const brief = (id) => ({ id, title: `Film ${id}`, release_date: `${1980 + (id % 40)}-01-01`, poster_path: poster, vote_average: 7 + (id % 15) / 10, vote_count: 2000 });
const pretend = (u) => {
  const id = Number(/^\/3\/movie\/(\d+)$/.exec(u.pathname)?.[1]), n = id > 9999 || id < 1000 ? house.indexOf(id) * 10 : id - 1000;
  if (id) return { ...brief(id), runtime: 100, overview: `Story ${id}`, tagline: `Tagline ${id}`, genres: [{ name: G[n % 4][0] }], keywords: { keywords: [{ id: n % 7, name: `theme ${n % 7}` }] }, credits: { crew: [{ id: n % 9, job: 'Director', name: `Director ${n % 9}` }], cast: [] }, recommendations: { results: [1, 2, 3, 4, 5, 6].map((k) => brief(1000 + ((n + k) % 120))) } };
  if (u.pathname === '/3/search/movie') return { results: /^Film \d+$/.test(u.searchParams.get('query')) ? [brief(Number(u.searchParams.get('query').slice(5)))] : [] };
  const page = Number(u.searchParams.get('page') ?? 1); return { results: Array.from({ length: page > 6 ? 0 : 20 }, (_, i) => brief(1000 + (page - 1) * 20 + i)) };
};
const realFetch = globalThis.fetch;
globalThis.fetch = (to, o) => { const u = new URL(to instanceof Request ? to.url : to); return u.hostname === 'api.themoviedb.org' ? Promise.resolve(Response.json(pretend(u))) : realFetch(to, o); };
let read = 0;
globalThis.Supabase = { ai: { Session: class { async run(t) { read++; return Array.from({ length: 384 }, (_, i) => Math.sin(t.length + i) / 14); } } } };
// Run the real functions in this process, standing in for the hosted ones.
let served;
globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: env.SERVICE_ROLE_KEY, TMDB_API_KEY: 'pretend' })[k] }, serve: (h) => { served = h; } };
await import('../supabase/functions/club-join/index.ts'); const joinHandler = served;
await import('../supabase/functions/club-reco/index.ts'); const recoHandler = served;
const ask = async (body) => { const r = await joinHandler(new Request('http://join', { method: 'POST', body: JSON.stringify(body) })); return { status: r.status, ...(await r.json()) }; };

const wipe = async () => { for (const [t, c] of [['rounds', 'id'], ['watches', 'film_id'], ['reactions', 'film_id'], ['passes', 'user_id'], ['ai_cache', 'key']]) await admin.from(t).delete().not(c, 'is', null); await admin.from('films').delete().neq('source', 'house'); };
await wipe();

execSync('npx vite build --outDir test-results/site --logLevel error', { env: { ...process.env, VITE_SUPABASE_URL: url, VITE_SUPABASE_KEY: env.ANON_KEY, VITE_CLUB_AI: 'on' }, stdio: 'inherit' });
const server = spawn('node', ['node_modules/vite/bin/vite.js', 'preview', '--outDir', 'test-results/site', '--port', String(port), '--strictPort'], { stdio: 'ignore' });
const browser = await chromium.launch();
let failed = false;
try {
  for (let i = 0; i < 40; i++) { if (await fetch(site).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 250)); }
  mkdirSync('test-results/shots', { recursive: true });
  const enter = async (name, device) => {
    const page = await (await browser.newContext({ ...devices[device], serviceWorkers: 'block' })).newPage();
    page.setDefaultTimeout(12000); page.problems = []; page.on('pageerror', (e) => page.problems.push(e.message));
    page.shot = (n) => page.screenshot({ path: `test-results/shots/${name}-${n}.png` });
    for (const [name, handler] of [['club-join', joinHandler], ['club-reco', recoHandler]]) await page.route(`**/functions/v1/${name}`, async (route) => {
      const q = route.request(), r = await handler(new Request('http://fn', { method: q.method(), headers: { Authorization: q.headers().authorization ?? '' }, body: q.postData() ?? undefined }));
      await route.fulfill({ status: r.status, headers: Object.fromEntries(r.headers), body: await r.text() });
    });
    await page.goto(`${site}/#join=${invite}`);
    await page.getByRole('button', { name: /This is me/ }).first().waitFor(); await page.shot('0-seats');
    await page.getByRole('button', { name: /This is me/ }).first().click();
    await page.getByLabel('Your name').fill(name[0].toUpperCase() + name.slice(1));
    await page.shot('0-join'); await page.getByRole('button', { name: 'Take my seat' }).click();
    // Face ID, played by Chromium's virtual authenticator.
    const cdp = await page.context().newCDPSession(page); await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    await page.getByRole('heading', { name: 'Lock your seat' }).waitFor(); await page.shot('0-faceid');
    await page.getByRole('button', { name: 'Turn on Face ID' }).click();
    await page.getByRole('heading', { name: 'Secret Match' }).waitFor();
    return page;
  };
  assert.equal((await ask({ code: 'guess', action: 'join', seat: 'a', name: 'X' })).status, 403);
  const ana = await enter('ana', 'iPhone 13');
  assert.equal((await ask({ code: invite, action: 'join', seat: 'a', name: 'X' })).status, 409);
  const ben = await enter('ben', 'iPad (gen 7)');
  step('each person takes their own seat through the invite link');
  assert.equal((await ask({ code: invite, action: 'join', seat: 'b', name: 'X' })).status, 403);
  assert.equal((await admin.from('invite').select('*')).data.length, 0);
  assert.equal((await admin.auth.admin.listUsers()).data.users.filter((u) => u.email.startsWith('x-')).length, 0);
  step('the link stops working once both seats are taken');
  await ana.reload(); await ana.getByRole('heading', { name: 'Secret Match' }).waitFor();

  // Suggestions arrive by themselves and are the same on both devices.
  const stocked = async () => (await admin.from('films').select('*').eq('source', 'reco')).data;
  for (let i = 0; i < 60 && ((await stocked()).length < 24 || !read || await ana.getByText(/Reading the stories|Choosing films|Finding posters/).count() || await ben.getByText(/Reading the stories|Choosing films|Finding posters/).count()); i++) await ana.waitForTimeout(500);
  assert.equal((await stocked()).length, 24); assert.ok(read > 10, 'the model read nothing');
  assert.equal((await recoHandler(new Request('http://fn', { method: 'POST', body: '{"action":"refresh"}' }))).status, 401);
  step('24 suggestions arrive for both, and strangers cannot ask for any');

  await ana.getByRole('button', { name: 'Shelf', exact: true }).click(); await ana.getByRole('button', { name: /^Seen it\?/ }).click();
  await ana.locator('.deck').waitFor(); await ana.waitForTimeout(500); await ana.shot('9-deck');
  const first = await ana.locator('.deck h3').innerText();
  await ana.locator('.deck').getByRole('button', { name: 'Seen it' }).click(); await ana.getByRole('button', { name: '5 out of 5' }).click();
  await ana.getByRole('button', { name: 'Not seen', exact: true }).last().click(); await ana.getByRole('button', { name: 'Want to see', exact: true }).last().click();
  await ana.getByText('3 answered').waitFor(); assert.notEqual(await ana.locator('.deck h3').innerText(), first);
  await ana.getByRole('button', { name: 'Close' }).click();
  for (let i = 0; i < 40 && (await admin.from('reactions').select('*')).data.length < 2; i++) await ana.waitForTimeout(250);
  const told = (await admin.from('reactions').select('*')).data; assert.equal(told.length, 2); assert.ok(told.some((r) => r.seen && r.rating === 5) && told.some((r) => r.want));
  assert.equal((await admin.from('passes').select('*')).data.length, 1);
  step('the quick quiz saves seen, wanted and not seen');
  // Wait for the suggestions to settle around the new answers.
  for (let i = 0, calm = 0; i < 80 && calm < 4; i++) { await ana.waitForTimeout(300); calm = await ana.getByText(/Reading the stories|Choosing films|Finding posters/).count() ? 0 : calm + 1; }
  assert.ok((await stocked()).some((f) => f.why?.a?.how === 'loved'), 'no suggestion explained by the 5 star film');
  await ana.getByRole('button', { name: 'For you two' }).click(); await ana.getByText(/Ana loved/).first().waitFor(); await ana.waitForTimeout(600); await ana.shot('10-foryou');
  step('suggestions follow the answers and say why');
  await ana.getByRole('button', { name: 'All', exact: true }).click();
  await ana.getByRole('button', { name: 'Options for The Usual Suspects' }).click(); await ana.waitForTimeout(500); await ana.shot('11-menu'); await ana.getByRole('button', { name: 'I have already seen it' }).click();
  const silence = ana.getByRole('button', { name: /^The Silence/ }).first(); await silence.evaluate((e) => e.scrollIntoView({ block: 'center' })); await ana.waitForTimeout(300); const box = await silence.boundingBox(); await ana.mouse.move(box.x + 40, box.y + 60); await ana.mouse.down(); await ana.waitForTimeout(700); await ana.mouse.up();
  await ana.getByRole('button', { name: 'Not for me' }).click(); await ana.getByRole('button', { name: 'Not for me' }).waitFor({ state: 'detached' });
  await ana.getByRole('button', { name: 'Seen', exact: true }).click(); await ana.getByRole('button', { name: /^The Usual Suspects.*seen by Ana/ }).waitFor(); await ana.waitForTimeout(500); await ana.shot('12-seen');
  step('three dots and press-and-hold mark films, and the seen library shows them');
  await ana.getByRole('button', { name: 'Tonight', exact: true }).click();

  // Everything the server ever tells Ben about picks, over HTTP or the live socket.
  const heard = []; let revealed = false;
  ben.on('response', async (r) => { if (r.url().includes('/rest/v1/picks')) { const early = !revealed; const t = await r.text().catch(() => ''); if (early) heard.push(t); } });

  await ana.shot('1-start');
  await ana.getByRole('button', { name: 'Start the match' }).click();
  await ben.getByRole('heading', { name: /pick up to 3/ }).waitFor();
  step('the round opens live on the other device');
  await ana.getByRole('button', { name: /^Coco/ }).click(); await ana.getByRole('button', { name: /^Whiplash/ }).click();
  assert.equal(await ana.getByRole('button', { name: /^(The Usual Suspects|The Silence)/ }).count(), 0, 'a seen or unwanted film is offered');
  await ana.reload(); await ana.getByRole('button', { name: /Lock in 2/ }).waitFor(); assert.equal(await ana.locator('.stamp').count(), 2);
  assert.equal((await admin.from('picks').select('*')).data.length, 0);
  step('unfinished picks survive leaving the app');
  await ana.shot('2-picking');
  await ana.getByRole('button', { name: /Lock in 2/ }).click();
  await ben.getByText('Ana has locked in. Your turn.').waitFor(); await ana.getByText('Waiting for Ben').waitFor();
  await ana.shot('3-waiting'); await ben.shot('3-turn');
  const text = await ben.locator('main').innerText(); assert.ok(!/picked/i.test(text));
  assert.ok(heard.length && heard.every((t) => t === '[]'), 'Ben received picks early: ' + heard);
  step("Ben is told Ana is done, and receives none of her picks");

  await ben.getByRole('button', { name: /^Coco/ }).click(); await ben.getByRole('button', { name: /^Prisoners/ }).click();
  revealed = true;
  await ben.getByRole('button', { name: /Lock in 2/ }).click();
  await Promise.all([ana, ben].map((p) => p.getByRole('heading', { name: "It's a match!" }).waitFor()));
  await Promise.all([ana, ben].map((p) => p.locator('.ticket').getByText('Coco', { exact: true }).waitFor()));
  await ana.waitForTimeout(2200); await ana.shot('4-match'); await ben.shot('4-match');
  step('both devices reveal the same match, live');

  await ana.getByRole('button', { name: 'We watched it' }).click();
  await ben.getByRole('button', { name: 'In your diary' }).waitFor();
  await ben.getByRole('button', { name: 'Diary', exact: true }).click(); await ben.getByText('Level 1 club').waitFor(); await ben.waitForTimeout(900); await ben.shot('5-diary');
  step('the diary updates on both devices');

  await ana.getByRole('button', { name: 'Shelf', exact: true }).click(); await ana.waitForTimeout(1200); await ana.shot('6-shelf');
  await ana.getByRole('button', { name: /^The Grand Budapest/ }).click();
  await ana.getByRole('button', { name: '4 out of 5' }).click(); await ana.getByRole('button', { name: 'Seen it', exact: true }).waitFor(); await ana.waitForTimeout(500); await ana.shot('7-film');
  await ana.getByRole('button', { name: 'Close' }).click();
  step('rating a film works');

  await ana.getByRole('button', { name: 'Tonight', exact: true }).click(); await ana.getByRole('button', { name: 'New round' }).click();
  await ana.getByRole('button', { name: 'One phone, pass it around' }).click();
  await ana.getByRole('button', { name: /^WALL/ }).click(); await ana.getByRole('button', { name: /Lock in 1/ }).click();
  await ana.getByRole('button', { name: 'I am Ben, ready' }).click(); assert.equal(await ana.locator('.stamp').count(), 0);
  await ana.getByRole('button', { name: /^WALL/ }).click(); await ana.getByRole('button', { name: /Lock in 1/ }).click();
  await ana.getByRole('heading', { name: "It's a match!" }).waitFor();
  step('pass-the-phone mode works');
  await ana.getByRole('button', { name: 'Usher', exact: true }).click(); await ana.waitForTimeout(500); await ana.shot('8-usher');
  for (const p of [ana, ben]) {
    assert.deepEqual(p.problems, []);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'page scrolls sideways');
  }

  await ana.getByRole('button', { name: 'Diary', exact: true }).click(); await ana.locator('summary').click(); await ana.getByRole('button', { name: 'Sign out' }).click();
  await ana.getByRole('button', { name: 'Use Face ID or fingerprint' }).click();
  await ana.getByRole('button', { name: 'Diary', exact: true }).click(); await ana.locator('summary').click();
  assert.equal(await ana.getByLabel('Your name').inputValue(), 'Ana');
  step('signing out and back in with Face ID works');
  step('no script errors, no sideways scrolling');
} catch (e) { failed = true; console.error('FAIL', e); } finally { await browser.close(); server.kill(); await wipe(); }
process.exit(failed ? 1 : 0);
