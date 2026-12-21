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
// Run the real club-join function in this process, standing in for the hosted one.
let joinHandler;
globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: env.SERVICE_ROLE_KEY })[k] }, serve: (h) => { joinHandler = h; } };
await import('../supabase/functions/club-join/index.ts');
const ask = async (body) => { const r = await joinHandler(new Request('http://join', { method: 'POST', body: JSON.stringify(body) })); return { status: r.status, ...(await r.json()) }; };

const wipe = async () => { for (const [t, c] of [['rounds', 'id'], ['watches', 'film_id'], ['reactions', 'film_id']]) await admin.from(t).delete().not(c, 'is', null); };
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
    page.problems = []; page.on('pageerror', (e) => page.problems.push(e.message));
    page.shot = (n) => page.screenshot({ path: `test-results/shots/${name}-${n}.png` });
    await page.route('**/functions/v1/club-join', async (route) => {
      const q = route.request(), r = await joinHandler(new Request('http://join', { method: q.method(), body: q.postData() ?? undefined }));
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

  // Everything the server ever tells Ben about picks, over HTTP or the live socket.
  const heard = []; let revealed = false;
  ben.on('response', async (r) => { if (r.url().includes('/rest/v1/picks')) { const early = !revealed; const t = await r.text().catch(() => ''); if (early) heard.push(t); } });

  await ana.shot('1-start');
  await ana.getByRole('button', { name: 'Start the match' }).click();
  await ben.getByRole('heading', { name: /pick up to 3/ }).waitFor();
  step('the round opens live on the other device');
  await ana.getByRole('button', { name: /^Coco/ }).click(); await ana.getByRole('button', { name: /^Whiplash/ }).click();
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
  await ana.getByRole('button', { name: '4 out of 5' }).click(); await ana.getByRole('button', { name: 'Seen it' }).waitFor(); await ana.waitForTimeout(500); await ana.shot('7-film');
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
