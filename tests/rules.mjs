// Adversarial checks of the database rules. Local Supabase only: it creates and deletes data.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

const URL_ = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
if (!['127.0.0.1', 'localhost'].includes(new URL(URL_).hostname)) {
  console.error(`Refusing to run against non-local database: ${URL_}`);
  process.exit(1);
}
let { SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE } = process.env;
if (!ANON || !SERVICE) {
  const out = execSync('npx supabase status -o json', { stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, DO_NOT_TRACK: '1' } }).toString();
  const s = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
  ANON ||= s.ANON_KEY;
  SERVICE ||= s.SERVICE_ROLE_KEY;
}

const client = (key = ANON) => createClient(URL_, key, { auth: { persistSession: false, autoRefreshToken: false } });
const admin = client(SERVICE), anon = client();
const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
const denied = (res, label) => assert.ok(res.error, `${label}: was allowed`);
const nothing = (res, label) => assert.ok(res.error ? res.error.code === '42501' : res.data.length === 0, `${label}: ${res.error?.message ?? 'rows leaked'}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
}

async function user(email) {
  const password = 'local-test-password-1';
  const found = ok(await admin.auth.admin.listUsers({ perPage: 1000 })).users.find((u) => u.email === email);
  if (found) ok(await admin.auth.admin.updateUserById(found.id, { password }));
  else ok(await admin.auth.admin.createUser({ email, password, email_confirm: true }));
  const c = client();
  c.id = ok(await c.auth.signInWithPassword({ email, password })).user.id;
  return c;
}

const TABLES = ['members', 'films', 'reactions', 'watches', 'rounds', 'picks', 'quiz_scores', 'ai_cache', 'ai_calls', 'invite', 'passes'];
const ANA = ['prisoners', 'silence', 'whiplash'];
const made = new Set();
let ana, ben, outsider;

const start = async (c = ana) => { const r = ok(await c.rpc('start_round')); made.add(r.id); return r; };
const lock = (c, r, films) => c.rpc('lock_picks', { p_round: r.id, p_films: films });
const round = async (c, r) => ok(await c.from('rounds').select().eq('id', r.id).single());
const picks = async (c, r) => ok(await c.from('picks').select().eq('round_id', r.id));
async function hidden(r) {
  assert.deepEqual(await picks(ben, r), []);
  assert.ok(ok(await ben.from('picks').select()).every((p) => p.round_id !== r.id), 'seen in unfiltered select');
  const head = await ben.from('picks').select('*', { count: 'exact', head: true }).eq('round_id', r.id);
  ok(head);
  assert.equal(head.count, 0);
}
// picks is unpublished, so only published tables get the "postgres_changes ok" message.
function listen(table, seen, published) {
  return new Promise((ready, fail) => {
    setTimeout(() => fail(new Error(`no realtime subscription to ${table}`)), 10000).unref();
    ben.channel(`t-${table}`)
      .on('postgres_changes', { event: '*', schema: 'public', table }, (p) => seen.push(p))
      .on('system', {}, (m) => published && m.extension === 'postgres_changes' && m.status === 'ok' && ready())
      .subscribe((status) => !published && status === 'SUBSCRIBED' && ready());
  });
}

try {
  [ana, ben, outsider] = await Promise.all(['ana', 'ben', 'outsider'].map((n) => user(`${n}@example.test`)));
  ok(await admin.from('members').delete().not('user_id', 'in', `(${ana.id},${ben.id})`));
  ok(await admin.from('members').upsert([{ user_id: ana.id, seat: 'a', name: 'Ana' }, { user_id: ben.id, seat: 'b', name: 'Ben' }]));
  ok(await admin.from('rounds').update({ status: 'cancelled' }).eq('status', 'open'));

  await test('only the server restocks suggestions, and never during a round', async () => {
    for (const c of [anon, ana, outsider]) denied(await c.rpc('restock', { p_new: [], p_fit: [] }), 'restock');
    denied(await ana.from('films').update({ fit: 1 }).eq('id', 'coco'), 'set fit');
    denied(await ana.from('films').insert({ title: 'X', source: 'reco' }), 'insert reco');
    const r = await start(); assert.equal(ok(await admin.rpc('restock', { p_new: [], p_fit: [] })), false);
    ok(await ana.rpc('cancel_round', { p_round: r.id })); assert.equal(ok(await admin.rpc('restock', { p_new: [], p_fit: [] })), true);
  });
  await test('house shelf: 10 films, max 2 per genre', async () => {
    const films = ok(await ana.from('films').select('genre').eq('source', 'house'));
    assert.equal(films.length, 10);
    for (const f of films) assert.ok(films.filter((g) => g.genre === f.genre).length <= 2, f.genre);
  });

  await test('a third seat is impossible', async () => {
    for (const seat of ['a', 'b', 'c']) {
      denied(await admin.from('members').insert({ user_id: outsider.id, seat, name: 'Out' }), `service seat ${seat}`);
      denied(await outsider.from('members').insert({ user_id: outsider.id, seat, name: 'Out' }), `self seat ${seat}`);
    }
  });

  const r1 = await start();
  const seen = { rounds: [], picks: [] };
  await test('realtime: Ben hears the lock but never Ana\'s film ids', async () => {
    try {
      await listen('rounds', seen.rounds, true);
      await listen('picks', seen.picks, false);
    } finally {
      ok(await lock(ana, r1, ANA)); // the later tests need Ana locked even if realtime is down
    }
    await sleep(3000);
    assert.ok(seen.rounds.some((p) => p.new.id === r1.id), 'no rounds event arrived, so the check proves nothing');
    const wire = JSON.stringify(seen);
    for (const id of ANA) assert.ok(!wire.includes(`"${id}"`), `payload contains ${id}`);
    assert.equal(seen.picks.length, 0);
  });
  await ben.removeAllChannels();

  await test('before Ben locks: no picks, no winner, only locked_seats', async () => {
    assert.equal((await picks(ana, r1)).length, 1);
    await hidden(r1);
    const r = await round(ben, r1);
    assert.deepEqual([r.status, r.locked_seats, r.winner_film_id, r.is_match], ['open', ['a'], null, null]);
  });

  await test('anonymous reads nothing from any table', async () => {
    for (const t of TABLES) nothing(await anon.from(t).select(), t);
    denied(await anon.rpc('start_round'), 'start_round');
    denied(await anon.rpc('lock_picks', { p_round: r1.id, p_films: ANA }), 'lock_picks');
  });

  await test('outsider reads zero rows and cannot act', async () => {
    for (const t of TABLES) nothing(await outsider.from(t).select(), t);
    denied(await outsider.rpc('start_round'), 'start_round');
    denied(await lock(outsider, r1, ANA), 'lock_picks');
    denied(await outsider.rpc('cancel_round', { p_round: r1.id }), 'cancel_round');
    denied(await outsider.rpc('watched_together', { p_film: 'coco' }), 'watched_together');
  });

  await test('members cannot read ai_cache / ai_calls / invite / passes', async () => {
    for (const t of ['ai_cache', 'ai_calls', 'invite', 'passes']) for (const c of [ana, ben]) nothing(await c.from(t).select(), t);
  });

  await test('Ben cannot write picks or rounds directly', async () => {
    denied(await ben.from('picks').insert({ round_id: r1.id, user_id: ben.id, film_ids: ['coco'] }), 'insert pick');
    denied(await ben.from('picks').update({ film_ids: ['coco'] }).eq('round_id', r1.id), 'update pick');
    denied(await ben.from('picks').delete().eq('round_id', r1.id), 'delete pick');
    denied(await ben.from('rounds').update({ status: 'revealed', locked_seats: ['a', 'b'] }).eq('id', r1.id), 'update round');
    assert.deepEqual((await picks(ana, r1))[0].film_ids.sort(), [...ANA].sort());
    assert.equal((await round(ana, r1)).status, 'open');
  });

  await test('Ben cannot write a reaction as Ana', async () => {
    denied(await ben.from('reactions').insert({ film_id: 'coco', user_id: ana.id, rating: 1 }), 'insert as Ana');
    assert.equal(ok(await admin.from('reactions').select().eq('film_id', 'coco').eq('user_id', ana.id).eq('rating', 1)).length, 0);
  });

  await test('invalid picks are rejected', async () => {
    const bad = { four: ['coco', 'walle', 'budapest', 'angrymen'], none: [], duplicate: ['coco', 'coco'], unknown: ['nope'], mixed: ['coco', 'nope'], null: null };
    for (const [label, films] of Object.entries(bad)) denied(await lock(ben, r1, films), label);
    await hidden(r1);
  });

  await test('Ana cannot lock twice', async () => denied(await lock(ana, r1, ['coco']), 'second lock'));

  await test('Ben locks: both see both sets, match wins', async () => {
    ok(await lock(ben, r1, ['whiplash', 'coco']));
    for (const c of [ana, ben]) {
      assert.equal((await picks(c, r1)).length, 2);
      const r = await round(c, r1);
      assert.deepEqual([r.status, r.is_match, r.winner_film_id], ['revealed', true, 'whiplash']);
    }
    denied(await lock(ben, r1, ['walle']), 'lock after reveal');
  });

  await test('no overlap: is_match false, winner from the union', async () => {
    const r = await start();
    ok(await lock(ana, r, ['coco']));
    const done = ok(await lock(ben, r, ['walle', 'budapest']));
    assert.deepEqual([done.status, done.is_match], ['revealed', false]);
    assert.ok(['coco', 'walle', 'budapest'].includes(done.winner_film_id), done.winner_film_id);
  });

  await test('simultaneous locks reveal exactly once', async () => {
    for (let i = 0; i < 5; i++) {
      const r = await start();
      const res = (await Promise.all([lock(ana, r, ['coco', 'walle']), lock(ben, r, ['walle'])])).map(ok);
      assert.deepEqual(res.map((x) => x.status).sort(), ['open', 'revealed']);
      const end = await round(ana, r);
      assert.deepEqual([end.status, end.winner_film_id, end.locked_seats.sort()], ['revealed', 'walle', ['a', 'b']]);
    }
  });

  await test('cancelled round keeps Ana\'s picks hidden and closed', async () => {
    const r = await start();
    ok(await lock(ana, r, ANA));
    ok(await ben.rpc('cancel_round', { p_round: r.id }));
    denied(await lock(ben, r, ['coco']), 'lock into cancelled');
    await hidden(r);
    assert.equal((await round(ben, r)).winner_film_id, null);
  });
} catch (e) {
  failed++;
  console.log(`FAIL setup\n     ${e.message}`);
} finally {
  await ben?.removeAllChannels();
  if (made.size) await test('cleanup', async () => ok(await admin.from('rounds').delete().in('id', [...made])));
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
