import { useCallback, useEffect, useState } from 'react';
import type { Runtime } from '../runtime.ts';
import { readMeta } from '../data/repositories.ts';
import { exportBackup, markExportDelivered } from '../data/backup/export.ts';
import { parseBackup, restoreBackup, listSafetyBackups, getSafetyBackupJson, type BackupSummary } from '../data/backup/import.ts';
import type { BackupFile } from '../data/backup/format.ts';
import { deliverFile } from '../pwa/deliver.ts';
import { getStorageInfo, requestPersistence, type StorageInfo } from '../pwa/storage.ts';
import { isIos, isStandalone } from '../pwa/env.ts';
import { loadTestNote, saveTestNote } from '../domain/testNote.ts';

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const mb = (n: number | null) => (n === null ? '—' : n > 1e9 ? `${(n / 1e9).toFixed(1)} Go` : `${(n / 1e6).toFixed(1)} Mo`);
const LABELS: Record<string, string> = {
  food_log_entries: 'Entrées du journal', user_foods: 'Aliments personnels', measurements: 'Mesures', nutrition_goals: 'Objectifs',
  body_stats_versions: 'Profil corporel', meal_categories: 'Catégories de repas',
};
const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
const DAY = 86_400_000;

export function DataScreen({ rt }: { rt: Runtime }) {
  const { db, writer } = rt;
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [lastExport, setLastExport] = useState<{ at: string | null; method: string | null }>({ at: null, method: null });
  const [lastRestore, setLastRestore] = useState<string | null>(null);
  const [safety, setSafety] = useState<Awaited<ReturnType<typeof listSafetyBackups>>>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ file: BackupFile; summary: BackupSummary; name: string } | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState('');
  const [persisted, setPersisted] = useState<string | null>(null);
  const [openCount, setOpenCount] = useState(rt.install.openCount);

  const refresh = useCallback(async () => {
    setInfo(await getStorageInfo());
    setLastExport({ at: await readMeta(db, 'last_export_at'), method: await readMeta(db, 'last_export_method') });
    setLastRestore(await readMeta(db, 'last_restore_at'));
    setSafety(await listSafetyBackups(db));
    setOpenCount(Number((await readMeta(db, 'open_count')) ?? '0'));
    setNote((await loadTestNote(db)) ?? '');
  }, [db]);

  useEffect(() => {
    void (async () => { const p = await requestPersistence(); setPersisted(p === null ? 'non pris en charge' : p ? 'accordé' : 'refusé'); await refresh(); })();
  }, [refresh]);

  const doExport = async () => {
    setBusy(true); setMsg(null);
    try {
      const { text, fileName } = await exportBackup(db, writer, APP_VERSION);
      const r = await deliverFile(fileName, text);
      if (r === 'cancelled') setMsg('Partage annulé : aucune sauvegarde externe n’a été enregistrée.');
      else {
        await markExportDelivered(writer, r === 'shared' ? 'share' : 'download');
        setMsg(r === 'shared' ? `Fichier remis via la feuille de partage : ${fileName}. Vérifie qu’il est bien enregistré dans Fichiers ou envoyé.` : `Téléchargement lancé : ${fileName}. Je ne peux pas vérifier qu’il a été enregistré : retrouve-le dans tes téléchargements.`);
      }
      await refresh();
    } catch (e) { setMsg(`Échec de l’export : ${e instanceof Error ? e.message : String(e)}`); }
    setBusy(false);
  };

  const onPick = async (f: File | undefined) => {
    setPreview(null); setPreviewErr(null); setConfirm(false);
    if (!f) return;
    try { setPreview({ ...(await parseBackup(await f.text())), name: f.name }); } catch (e) { setPreviewErr(e instanceof Error ? e.message : String(e)); }
  };

  const doRestore = async () => {
    if (!preview || !confirm) return;
    setBusy(true); setMsg(null);
    try {
      await restoreBackup(db, writer, preview.file, APP_VERSION);
      setMsg('Restauration terminée. Une sauvegarde de sécurité de l’état précédent a été conservée sur cet appareil.');
      setPreview(null); setConfirm(false);
      await refresh();
    } catch (e) { setMsg(`Restauration échouée, aucune donnée modifiée : ${e instanceof Error ? e.message : String(e)}`); }
    setBusy(false);
  };

  const downloadSafety = async (id: string, at: string) => {
    const json = await getSafetyBackupJson(db, id);
    if (json) await deliverFile(`nutri-local-securite-${at.slice(0, 16).replace(/[:T]/g, '-')}.json`, json);
  };

  const age = lastExport.at ? Date.now() - new Date(lastExport.at).getTime() : null;
  const standalone = isStandalone();

  return (
    <>
      <div className={age === null || age > 7 * DAY ? 'warn' : 'card'}>
        <h2>Sauvegarde externe</h2>
        <div className="row"><span>Dernier fichier remis</span><b>{fmt(lastExport.at)}{lastExport.method ? ` (${lastExport.method === 'share' ? 'partage' : 'téléchargement'})` : ''}</b></div>
        {age === null && <p className="note">Aucune sauvegarde externe. L’enregistrement automatique est synchronisé avec ton compte lorsqu’une connexion est disponible. L’export JSON reste recommandé comme sauvegarde indépendante.</p>}
        {age !== null && age > 7 * DAY && <p className="note">Dernière sauvegarde il y a plus de 7 jours.</p>}
        <div className="btns" style={{ marginTop: 10 }}><button disabled={busy} onClick={doExport}>Exporter une sauvegarde (JSON)</button></div>
        <p className="note">Les saisies sont d’abord enregistrées sur cet appareil, puis synchronisées avec ton compte Nutri-Local lorsque le réseau est disponible. L’export JSON fournit une copie indépendante à conserver ailleurs.</p>
        {msg && <p className="note" style={{ color: 'var(--fg)' }}>{msg}</p>}
      </div>

      <div className="card">
        <h2>Restaurer une sauvegarde</h2>
        <input type="file" accept="application/json,.json" onChange={(e) => void onPick(e.target.files?.[0])} />
        {previewErr && <div className="banner ko">{previewErr}</div>}
        {preview && (
          <>
            <div className="row"><span>Fichier</span><b>{preview.name}</b></div>
            <div className="row"><span>Créé le</span><b>{fmt(preview.summary.createdAt)}</b></div>
            <div className="row"><span>Version appli / schéma</span><b>{preview.summary.appVersion} / {preview.summary.schemaVersion}</b></div>
            {preview.summary.logDateRange && <div className="row"><span>Journal du</span><b>{preview.summary.logDateRange[0]} au {preview.summary.logDateRange[1]}</b></div>}
            {Object.entries(LABELS).map(([k, l]) => <div className="row" key={k}><span>{l}</span><b>{preview.summary.counts[k] ?? 0}</b></div>)}
            <div className="warn" style={{ marginTop: 10 }}>Toutes les données actuelles de cet appareil seront <b>remplacées</b> par celles de ce fichier. Une sauvegarde de sécurité de l’état actuel est créée juste avant (conservée sur cet appareil).</div>
            <label className="chk"><input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />J’ai compris : mes données actuelles seront remplacées.</label>
            <div className="btns">
              <button className="sec" disabled={busy} onClick={doExport}>Exporter d’abord mes données actuelles</button>
              <button className="danger" disabled={busy || !confirm} onClick={doRestore}>Restaurer</button>
            </div>
          </>
        )}
      </div>

      {safety.length > 0 && (
        <div className="card list">
          <h2>Sauvegardes de sécurité (cet appareil)</h2>
          {safety.map((s) => (
            <div className="row" key={s.id}><span>{fmt(s.createdAt)} · {s.reason}</span><button className="sec" onClick={() => void downloadSafety(s.id, s.createdAt)}>Exporter</button></div>
          ))}
          <p className="note">Elles protègent contre une mauvaise restauration, pas contre la perte de l’appareil ou du navigateur.</p>
        </div>
      )}

      <div className="card">
        <h2>Stockage de cet appareil</h2>
        <div className="row"><span>Mode d’affichage</span><b>{standalone ? 'Application installée' : 'Onglet du navigateur'}</b></div>
        <div className="row"><span>Stockage persistant</span><b>{persisted ?? '…'}{info?.persisted === false ? ' (non garanti)' : ''}</b></div>
        <div className="row"><span>Utilisé / quota</span><b>{mb(info?.usageBytes ?? null)} / {mb(info?.quotaBytes ?? null)}</b></div>
        <div className="row"><span>Ouvertures de l’app</span><b>{openCount}</b></div>
        <div className="row"><span>Dernière restauration</span><b>{fmt(lastRestore)}</b></div>
        <p className="note">Les données personnelles sont associées à ton compte et synchronisées entre tes appareils lorsque la connexion est disponible. Une copie locale est conservée pour permettre l’utilisation hors ligne. Les sauvegardes JSON restent propres à cet appareil.</p>
      </div>

      {isIos() && !standalone && (
        <div className="warn">
          <b>Installer sur l’écran d’accueil :</b> touche le bouton Partager de Safari, puis « Sur l’écran d’accueil ». Ouvre ensuite Nutri-Local depuis son icône. Les données saisies dans Safari AVANT l’installation ne sont pas dans l’app installée : exporte-les puis restaure-les.
        </div>
      )}

      <div className="card">
        <h2>Test d’enregistrement automatique</h2>
        <textarea value={note} placeholder="Écris ici : chaque frappe est enregistrée automatiquement." onChange={(e) => { setNote(e.target.value); void saveTestNote(writer, e.target.value).catch(() => undefined); }} />
        <div className="btns"><button className="sec" onClick={async () => setMsg(`Relu depuis la base : « ${(await loadTestNote(db)) ?? '(vide)'} »`)}>Relire depuis la base</button></div>
        <p className="note">Zone temporaire de l’étape 1 : ferme complètement l’app, rouvre-la, le texte doit être là.</p>
      </div>
      <p className="note" style={{ textAlign: 'center' }}>Nutri-Local v{APP_VERSION} · identifiant {rt.install.installId.slice(0, 8)}</p>
    </>
  );
}
