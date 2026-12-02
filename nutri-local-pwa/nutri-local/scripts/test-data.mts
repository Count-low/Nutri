// npm run test  — IndexedDB simulé (fake-indexeddb) : valide la logique de stockage, d'écriture et de sauvegarde.
// NE remplace PAS les tests dans un vrai navigateur ni sur iPhone (voir README, section Tests).
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { openDb, DbVersionError } from '../src/data/idb/database.ts';
import { Writer, read, req } from '../src/data/idb/writer.ts';
import { STORES, PERSONAL_STORES, DB_VERSION } from '../src/data/idb/schema.ts';
import { SaveStatusStore, type SaveState } from '../src/domain/saveStatus.ts';
import { openInstallation } from '../src/domain/installation.ts';
import { readMeta, putMetaTx } from '../src/data/repositories.ts';
import { buildBackup, serializeBackup, exportBackup, markExportDelivered } from '../src/data/backup/export.ts';
import { parseBackup, restoreBackup, createSafetyBackup, listSafetyBackups, getSafetyBackupJson } from '../src/data/backup/import.ts';
import { canonicalJson, BackupError } from '../src/data/backup/format.ts';

let n = 0;
async function device() {
  const db = await openDb(`dev${++n}`);
  const status = new SaveStatusStore();
  const writer = new Writer(db, status);
  return { db, status, writer, name: `dev${n}` };
}
type Dev = Awaited<ReturnType<typeof device>>;
const results: { name: string; ok: boolean; err?: string }[] = [];
async function test(name: string, fn: () => Promise<void>) {
  try { await fn(); results.push({ name, ok: true }); } catch (e) { results.push({ name, ok: false, err: e instanceof Error ? `${e.message}` : String(e) }); }
}
const NOW = '2026-12-01T10:00:00.000Z';
const logRow = (i: number, date = '2026-12-01') => ({ id: `log${i}`, log_date: date, category_id: 'cat_lunch', quantity: 100 + i, snap_name: `Aliment é€ ${i}`, snap_basis: 'g', snap_source: 'user', snap_kcal_100: 130, created_at: NOW, updated_at: NOW, deleted_at: null });
const putRows = (d: Dev, store: string, rows: object[]) => d.writer.write([store], (tx) => { for (const r of rows) tx.objectStore(store).put(r); });
const count = (d: Dev, store: string) => read(d.db, [store], (tx) => req(tx.objectStore(store).count()));
const getAll = (d: Dev, store: string) => read(d.db, [store], (tx) => req(tx.objectStore(store).getAll()));
const rejectsCode = async (p: Promise<unknown>, code: string) => {
  try { await p; } catch (e) { assert.ok(e instanceof BackupError, `BackupError attendu, reçu ${String(e)}`); assert.equal(e.code, code); return; }
  assert.fail(`rejet « ${code} » attendu`);
};
const tamper = (text: string, fn: (o: any) => void) => { const o = JSON.parse(text); fn(o); return JSON.stringify(o); };

// ───────── Base et migrations ─────────
await test('création : version 1, 11 stores, tous les index du schéma', async () => {
  const d = await device();
  assert.equal(d.db.version, DB_VERSION);
  const names = [...d.db.objectStoreNames].sort();
  assert.deepEqual(names, Object.keys(STORES).sort());
  const tx = d.db.transaction(names, 'readonly');
  for (const [s, def] of Object.entries(STORES)) {
    const have = [...tx.objectStore(s).indexNames].sort();
    assert.deepEqual(have, def.indexes.map((i) => i.name).sort(), `index de ${s}`);
  }
  assert.equal(tx.objectStore('foods').index('by_source_record').unique, true);
});
await test('catégories par défaut créées (dont Gourmandise) et historique de schéma', async () => {
  const d = await device();
  const cats = (await getAll(d, 'meal_categories')) as { name: string }[];
  assert.deepEqual(cats.map((c) => c.name).sort(), ['Collation', 'Déjeuner', 'Dîner', 'Gourmandise', 'Petit-déjeuner']);
  assert.ok((await readMeta(d.db, 'schema_history'))?.includes('"version":1'));
});
await test('réouverture : données conservées, pas de doublon de catégories', async () => {
  const d = await device();
  await putRows(d, 'food_log_entries', [logRow(1)]);
  d.db.close();
  const db2 = await openDb(d.name);
  const w2 = new Writer(db2, new SaveStatusStore());
  const d2 = { ...d, db: db2, writer: w2 };
  assert.equal(await count(d2, 'food_log_entries'), 1);
  assert.equal(await count(d2, 'meal_categories'), 5);
});
await test('base plus récente que l’application : ouverture refusée avec message clair', async () => {
  await new Promise<void>((res, rej) => { const r = indexedDB.open('futur', 99); r.onsuccess = () => { r.result.close(); res(); }; r.onerror = () => rej(r.error); });
  await assert.rejects(openDb('futur'), DbVersionError);
});

// ───────── Écriture fiable ─────────
await test('100 écritures rapides sans attendre : toutes présentes, dernière valeur gagnante, ordre respecté', async () => {
  const d = await device();
  const ps: Promise<unknown>[] = [];
  for (let i = 1; i <= 100; i++) {
    ps.push(d.writer.write(['app_meta', 'food_log_entries'], (tx) => { putMetaTx(tx, 'compteur', String(i)); tx.objectStore('food_log_entries').put(logRow(i)); }));
  }
  await Promise.all(ps);
  assert.equal(await readMeta(d.db, 'compteur'), '100');
  assert.equal(await count(d, 'food_log_entries'), 100);
  assert.deepEqual(d.status.getSnapshot().kind, 'saved');
});
await test('la promesse d’écriture ne se résout qu’une fois les données relisibles (écriture confirmée)', async () => {
  const d = await device();
  await d.writer.write(['app_meta'], (tx) => { putMetaTx(tx, 'k', 'v'); /* requête non attendue exprès */ });
  assert.equal(await readMeta(d.db, 'k'), 'v');
});
await test('états : saving pendant l’écriture, saved seulement à la fin, jamais saved avant', async () => {
  const d = await device();
  const seen: string[] = [];
  d.status.subscribe(() => seen.push(d.status.getSnapshot().kind));
  const p = d.writer.write(['app_meta'], (tx) => putMetaTx(tx, 'a', '1'));
  assert.deepEqual(d.status.getSnapshot().kind, 'saving');
  await p;
  assert.deepEqual(seen, ['saving', 'saved']);
});
await test('atomicité : une étape en échec (clé en double) annule toute la transaction', async () => {
  const d = await device();
  await putRows(d, 'user_foods', [{ id: 'u1', name: 'Existant', created_at: NOW, updated_at: NOW }]);
  await assert.rejects(d.writer.write(['app_meta', 'user_foods'], (tx) => {
    putMetaTx(tx, 'ne-doit-pas-exister', 'x');
    tx.objectStore('user_foods').add({ id: 'u1', name: 'Doublon' }); // ConstraintError
  }));
  assert.equal(await readMeta(d.db, 'ne-doit-pas-exister'), null);
  assert.equal(((await getAll(d, 'user_foods')) as { name: string }[])[0]?.name, 'Existant');
  assert.equal(d.status.getSnapshot().kind, 'error');
});
await test('exception dans la fonction : rollback complet, et la file continue de fonctionner', async () => {
  const d = await device();
  await assert.rejects(d.writer.write(['app_meta'], async (tx) => { putMetaTx(tx, 'x', '1'); await req(tx.objectStore('app_meta').get('x')); throw new Error('boum'); }), /boum/);
  assert.equal(await readMeta(d.db, 'x'), null);
  await d.writer.write(['app_meta'], (tx) => putMetaTx(tx, 'y', '2'));
  assert.equal(await readMeta(d.db, 'y'), '2');
  assert.equal(d.status.getSnapshot().kind, 'saved', 'une écriture réussie après une erreur ramène à « Enregistré »');
});
await test('erreur d’écriture : l’état « error » est signalé, pas « saved »', async () => {
  const d = await device();
  const kinds: SaveState['kind'][] = [];
  d.status.subscribe(() => kinds.push(d.status.getSnapshot().kind));
  await assert.rejects(d.writer.write(['app_meta'], () => { throw new Error('disque plein'); }));
  assert.ok(!kinds.includes('saved'));
  const s = d.status.getSnapshot();
  assert.equal(s.kind, 'error');
  assert.match((s as { message: string }).message, /disque plein/);
});

// ───────── Installation ─────────
await test('installation : identité + profil créés une fois, compteur incrémenté, identité stable', async () => {
  const d = await device();
  const a = await openInstallation(d.writer);
  const b = await openInstallation(d.writer);
  assert.equal(b.installId, a.installId);
  assert.equal(b.openCount, a.openCount + 1);
  assert.equal(await count(d, 'profile'), 1);
});

// ───────── Sauvegarde / restauration ─────────
async function populated(): Promise<Dev> {
  const d = await device();
  await openInstallation(d.writer);
  await putRows(d, 'food_log_entries', Array.from({ length: 30 }, (_, i) => logRow(i, `2026-11-${String(1 + (i % 28)).padStart(2, '0')}`)));
  await putRows(d, 'user_foods', [{ id: 'u1', name: 'Mon pain 🍞', kcal_100: 250, created_at: NOW, updated_at: NOW }]);
  await putRows(d, 'measurements', [{ id: 'm1', type: 'weight', value: 80.4, unit: 'kg', measured_on: '2026-12-01', created_at: NOW }]);
  return d;
}
await test('export : structure, comptes, empreinte valide, clés locales et tables non personnelles exclues', async () => {
  const d = await populated();
  const { file, text } = await exportBackup(d.db, d.writer, '1.2.3');
  assert.equal(file.format, 'nutri-local-backup');
  assert.equal(file.counts.food_log_entries, 30);
  assert.equal(file.appVersion, '1.2.3');
  assert.deepEqual(Object.keys(file.data).sort(), [...PERSONAL_STORES].sort());
  const keys = file.data.app_meta.map((r) => r.key);
  assert.ok(keys.includes('install_id') && !keys.includes('open_count') && !keys.includes('schema_history'));
  const { summary } = await parseBackup(text);
  assert.deepEqual(summary.logDateRange, ['2026-11-01', '2026-11-28']);
  assert.equal((await getAll(d, 'backup_log')).length, 1);
});
await test('aller-retour entre deux appareils : les données de B deviennent identiques à celles de A', async () => {
  const a = await populated();
  const b = await device();
  await openInstallation(b.writer);
  await putRows(b, 'user_foods', [{ id: 'autre', name: 'À effacer', created_at: NOW, updated_at: NOW }]);
  const { text } = await exportBackup(a.db, a.writer, 't');
  const { file } = await parseBackup(text);
  await restoreBackup(b.db, b.writer, file, 't');
  const ea = await buildBackup(a.db, 't'), eb = await buildBackup(b.db, 't');
  assert.deepEqual(eb.data, ea.data);
  assert.equal(eb.checksum.value, ea.checksum.value);
});
await test('restauration : compteur local de l’appareil conservé, dernière restauration enregistrée, journal tenu', async () => {
  const a = await populated();
  const b = await device();
  await openInstallation(b.writer); await openInstallation(b.writer);
  const before = await readMeta(b.db, 'open_count');
  const { file } = await parseBackup((await exportBackup(a.db, a.writer, 't')).text);
  await restoreBackup(b.db, b.writer, file, 't');
  assert.equal(await readMeta(b.db, 'open_count'), before);
  assert.ok(await readMeta(b.db, 'last_restore_at'));
  assert.ok(((await getAll(b, 'backup_log')) as { kind: string }[]).some((r) => r.kind === 'restore'));
});
await test('sauvegarde de sécurité créée AVANT remplacement et contient l’ancien état, restaurable', async () => {
  const a = await populated();
  const b = await device();
  await openInstallation(b.writer);
  await putRows(b, 'user_foods', [{ id: 'precieux', name: 'Donnée de B', created_at: NOW, updated_at: NOW }]);
  const { file } = await parseBackup((await exportBackup(a.db, a.writer, 't')).text);
  const r = await restoreBackup(b.db, b.writer, file, 't');
  assert.ok(!((await getAll(b, 'user_foods')) as { id: string }[]).some((x) => x.id === 'precieux'), 'remplacé');
  const json = await getSafetyBackupJson(b.db, r.safetyBackupId);
  assert.ok(json);
  const old = await parseBackup(json!);
  assert.ok(old.file.data.user_foods.some((x) => x.id === 'precieux'), 'la sécurité contient la donnée remplacée');
  await restoreBackup(b.db, b.writer, old.file, 't'); // retour en arrière
  assert.ok(((await getAll(b, 'user_foods')) as { id: string }[]).some((x) => x.id === 'precieux'));
});
await test('restauration en échec en cours de route : AUCUNE donnée modifiée (atomicité)', async () => {
  const a = await populated();
  const b = await device();
  await openInstallation(b.writer);
  await putRows(b, 'user_foods', [{ id: 'garde-moi', name: 'Intact', created_at: NOW, updated_at: NOW }]);
  const { file } = await parseBackup((await exportBackup(a.db, a.writer, 't')).text);
  const before = await buildBackup(b.db, 't');
  const proto = IDBObjectStore.prototype as any; const orig = proto.put; let calls = 0;
  proto.put = function (this: IDBObjectStore, v: unknown, ...r: unknown[]) { if (this.name === 'food_log_entries' && ++calls === 10) throw new Error('panne simulée'); return orig.call(this, v, ...r); };
  try { await assert.rejects(restoreBackup(b.db, b.writer, file, 't'), /panne simulée/); } finally { proto.put = orig; }
  const after = await buildBackup(b.db, 't');
  assert.deepEqual(after.data, before.data);
  assert.equal(b.status.getSnapshot().kind, 'error');
});
await test('sauvegardes de sécurité : seules les 3 dernières sont conservées', async () => {
  const d = await populated();
  for (let i = 0; i < 5; i++) await createSafetyBackup(d.db, d.writer, 't', `essai ${i}`);
  const l = await listSafetyBackups(d.db);
  assert.equal(l.length, 3);
  assert.deepEqual(l.map((x) => x.reason), ['essai 4', 'essai 3', 'essai 2']);
});
await test('fichiers invalides refusés : JSON, format, version, structure, doublons, comptes, empreinte', async () => {
  const d = await populated();
  const good = (await exportBackup(d.db, d.writer, 't')).text;
  await rejectsCode(parseBackup('pas du json {'), 'invalid_json');
  await rejectsCode(parseBackup('{"a":1}'), 'wrong_format');
  await rejectsCode(parseBackup(tamper(good, (o) => { o.formatVersion = 9; })), 'format_version');
  await rejectsCode(parseBackup(tamper(good, (o) => { o.schemaVersion = DB_VERSION + 1; })), 'too_new');
  await rejectsCode(parseBackup(tamper(good, (o) => { o.schemaVersion = 0; })), 'schema');
  await rejectsCode(parseBackup(tamper(good, (o) => { delete o.data.measurements; })), 'missing_store');
  await rejectsCode(parseBackup(tamper(good, (o) => { o.data.foods = []; })), 'unknown_store');
  await rejectsCode(parseBackup(tamper(good, (o) => { o.data.food_log_entries[1].id = o.data.food_log_entries[0].id; })), 'duplicate');
  await rejectsCode(parseBackup(tamper(good, (o) => { o.data.measurements[0].id = ''; })), 'bad_record');
  await rejectsCode(parseBackup(tamper(good, (o) => { o.counts.food_log_entries = 5; })), 'counts');
  await rejectsCode(parseBackup(tamper(good, (o) => { o.data.measurements[0].value = 70; })), 'checksum');
  await rejectsCode(parseBackup(tamper(good, (o) => { o.checksum.value = 'ab'; })), 'checksum');
});
await test('empreinte indépendante de l’ordre des clés ; BOM UTF-8 toléré ; accents/emoji intacts', async () => {
  const d = await populated();
  const { text } = await exportBackup(d.db, d.writer, 't');
  const reordered = JSON.stringify(JSON.parse(text), (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v));
  const p = await parseBackup('\uFEFF' + reordered);
  assert.ok(p.file.data.user_foods.some((x) => x.name === 'Mon pain 🍞'));
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] }), '{"a":[2,{"c":2,"d":1}],"b":1}');
});
await test('volume : 5 000 entrées exportées, validées et restaurées à l’identique', async () => {
  const a = await device(); await openInstallation(a.writer);
  await putRows(a, 'food_log_entries', Array.from({ length: 5000 }, (_, i) => logRow(i)));
  const t0 = Date.now();
  const { text } = await exportBackup(a.db, a.writer, 't');
  const b = await device();
  await restoreBackup(b.db, b.writer, (await parseBackup(text)).file, 't');
  assert.equal(await count(b, 'food_log_entries'), 5000);
  assert.deepEqual((await buildBackup(b.db, 't')).data, (await buildBackup(a.db, 't')).data);
  console.log(`      (5000 entrées, export+validation+restauration : ${Date.now() - t0} ms, ${(text.length / 1024).toFixed(0)} Ko)`);
});
await test('dernière sauvegarde externe : mémorisée séparément de l’enregistrement automatique', async () => {
  const d = await device();
  assert.equal(await readMeta(d.db, 'last_export_at'), null);
  await markExportDelivered(d.writer, 'share');
  assert.ok(await readMeta(d.db, 'last_export_at'));
  assert.equal(await readMeta(d.db, 'last_export_method'), 'share');
});

let failed = 0;
for (const r of results) { if (!r.ok) failed++; console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.err ? `\n      → ${r.err}` : ''}`); }
console.log(`\n${results.length - failed}/${results.length} tests réussis`);
process.exit(failed ? 1 : 0);
