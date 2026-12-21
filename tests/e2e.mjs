// Two people, two devices, one Secret Match, against a local Supabase.
import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createClient } from '@supabase/supabase-js';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const env = JSON.parse(execSync('npx supabase status -o json', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().match(/\{[\s\S]*\}/)[0]);
const url = env.API_URL, port = 4179, site = `http://localhost:${port}`;
assert.match(new URL(url).hostname, /^(127\.0\.0\.1|localhost)$/, 'refusing to run against a real project');
const admin = createClient(url, env.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const password = crypto.randomUUID();
const step = (s) => console.log('ok  ', s);

const { data: { users } } = await admin.auth.admin.listUsers();
for (const [seat, name] of [['a', 'Ana'], ['b', 'Ben']]) {
  const email = `${name.toLowerCase()}@example.test`;
  let id = users.find((u) => u.email === email)?.id;
  if (id) await admin.auth.admin.updateUserById(id, { password });
  else id = (await admin.auth.admin.createUser({ email, password, email_confirm: true })).data.user.id;
  const { error } = await admin.from('members').upsert({ user_id: id, seat, name }); assert.ifError(error);
}
const wipe = async () => { for (const [t, c] of [['rounds', 'id'], ['watches', 'film_id'], ['reactions', 'film_id']]) await admin.from(t).delete().not(c, 'is', null); };
await wipe();

execSync('npx vite build --outDir test-results/site --logLevel error', { env: { ...process.env, VITE_SUPABASE_URL: url, VITE_SUPABASE_KEY: env.ANON_KEY }, stdio: 'inherit' });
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
    await page.goto(site); await page.shot('0-door');
    await page.getByLabel('Email').fill(`${name}@example.test`); await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Come in' }).click();
    await page.getByRole('heading', { name: 'Secret Match' }).waitFor();
    return page;
  };
  const [ana, ben] = await Promise.all([enter('ana', 'iPhone 13'), enter('ben', 'iPad (gen 7)')]);
  step('both sign in on their own device');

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

  // Face ID, played by Chromium's virtual authenticator.
  const cdp = await ana.context().newCDPSession(ana);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await ana.getByRole('button', { name: 'Tonight', exact: true }).click();
  await ana.getByRole('button', { name: 'Set it up' }).click(); await ana.getByText('Done. Next time').waitFor();
  await ana.getByRole('button', { name: 'Diary', exact: true }).click(); await ana.locator('summary').click(); await ana.getByRole('button', { name: 'Sign out' }).click();
  await ana.getByRole('button', { name: 'Use Face ID or fingerprint' }).click();
  await ana.getByRole('button', { name: 'Diary', exact: true }).click(); await ana.locator('summary').click();
  assert.equal(await ana.getByLabel('Your name').inputValue(), 'Ana');
  step('signing in with a passkey works');
  step('no script errors, no sideways scrolling');
} catch (e) { failed = true; console.error('FAIL', e); } finally { await browser.close(); server.kill(); await wipe(); }
process.exit(failed ? 1 : 0);
