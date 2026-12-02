import { useCallback, useEffect, useState } from 'react';
import type { Runtime } from '../runtime.ts';
import { readMeta } from '../data/repositories.ts';
import { exportBackup, markExportDelivered } from '../data/backup/export.ts';
import { parseBackup, restoreBackup, listSafetyBackups, getSafetyBackupJson, type BackupSummary } from '../data/backup/import.ts';
import type { BackupFile } from '../data/backup/format.ts';
import { deliverFile } from '../pwa/deliver.ts';
import { getStorageInfo, requestPersistence, type StorageInfo } from '../pwa/storage.ts';
import { isIos, isStandalone } from '../pwa/env.ts';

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
  const [persisted, setPersisted] = useState<string | null>(null);
  const [openCount, setOpenCount] = useState(rt.install.openCount);

  const refresh = useCallback(async () => {
    setInfo(await getStorageInfo());
    setLastExport({ at: await readMeta(db, 'last_export_at'), method: await readMeta(db, 'last_export_method') });
    setLastRestore(await readMeta(db, 'last_restore_at'));
    setSafety(await listSafetyBackups(db));
    setOpenCount(Number((await readMeta(db, 'open_count')) ?? '0'));
  }, [db]);

  useEffect(() => {
    void (async () => {
      const p = await requestPersistence();
      setPersisted(p === null ? 'non pris en charge' : p ? 'accordé' : 'refusé');
      await refresh();
    })();
  }, [refresh]);

  const doExport = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const { text, fileName } = await exportBackup(db, writer, APP_VERSION);
      const result = await deliverFile(fileName, text);
      if (result === 'cancelled') {
        setMsg('Export annulé. Aucune sauvegarde externe n’a été créée.');
      } else {
        await markExportDelivered(writer, result === 'shared' ? 'share' : 'download');
        setMsg(result === 'shared'
          ? `Fichier transmis : ${fileName}. Vérifie qu’il est bien enregistré dans Fichiers ou envoyé.`
          : `Téléchargement lancé : ${fileName}. Retrouve-le dans le dossier Téléchargements.`);
      }
      await refresh();
    } catch (e) {
      setMsg(`Échec de l’export : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const onPick = async (file: File | undefined) => {
    setPreview(null);
    setPreviewErr(null);
    setConfirm(false);
    if (!file) return;
    try {
      setPreview({ ...(await parseBackup(await file.text())), name: file.name });
    } catch (e) {
      setPreviewErr(e instanceof Error ? e.message : String(e));
    }
  };

  const doRestore = async () => {
    if (!preview || !confirm) return;
    setBusy(true);
    setMsg(null);
    try {
      await restoreBackup(db, writer, preview.file, APP_VERSION);
      setMsg('Restauration terminée. Une sauvegarde de sécurité de l’état précédent a été conservée sur cet appareil.');
      setPreview(null);
      setConfirm(false);
      await refresh();
    } catch (e) {
      setMsg(`Restauration échouée : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const downloadSafety = async (id: string, at: string) => {
    try {
      const json = await getSafetyBackupJson(db, id);
      if (json) await deliverFile(`nutri-local-securite-${at.slice(0, 16).replace(/[:T]/g, '-')}.json`, json);
    } catch (e) {
      setMsg(`Export de la sauvegarde impossible : ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const age = lastExport.at ? Date.now() - new Date(lastExport.at).getTime() : null;
  const standalone = isStandalone();
  const exportLabel = lastExport.at ? `Dernier export : ${fmt(lastExport.at)}` : 'Aucune sauvegarde externe pour le moment';

  return (
    <section className="settings-data">
      <div className="settings-section-list">
        <details className="settings-accordion">
          <summary>
            <span className="settings-icon">↧</span>
            <span className="settings-summary-copy"><b>Sauvegarder mes données</b><small>{exportLabel}</small></span>
            <span className="settings-chevron">⌄</span>
          </summary>
          <div className="settings-accordion-body">
            <div className={age === null || age > 7 * DAY ? 'settings-inline-note' : 'settings-inline-note positive'}>
              {age === null
                ? 'Ton compte synchronise les données entre appareils. Un fichier JSON supplémentaire te permet toutefois de conserver une copie indépendante.'
                : age > 7 * DAY
                  ? 'Ta dernière sauvegarde date de plus de 7 jours. Pense à en créer une nouvelle.'
                  : 'Une sauvegarde JSON récente est disponible.'}
            </div>
            <button type="button" className="primary-button wide" disabled={busy} onClick={() => void doExport()}>
              {busy ? 'Préparation…' : 'Exporter une sauvegarde JSON'}
            </button>
            <p className="hint">Le fichier contient tes données nutritionnelles et peut être conservé sur ton ordinateur, dans Fichiers ou sur un espace personnel sécurisé.</p>
          </div>
        </details>

        <details className="settings-accordion">
          <summary>
            <span className="settings-icon">↥</span>
            <span className="settings-summary-copy"><b>Restaurer une sauvegarde</b><small>Importer un fichier JSON existant</small></span>
            <span className="settings-chevron">⌄</span>
          </summary>
          <div className="settings-accordion-body">
            <label className="settings-file-label">Choisir un fichier de sauvegarde
              <input type="file" accept="application/json,.json" onChange={(event) => void onPick(event.target.files?.[0])} />
            </label>
            {previewErr && <div className="banner ko">{previewErr}</div>}
            {preview && (
              <div className="restore-preview">
                <h3>Contenu du fichier</h3>
                <div className="settings-info-row"><span>Fichier</span><b>{preview.name}</b></div>
                <div className="settings-info-row"><span>Créé le</span><b>{fmt(preview.summary.createdAt)}</b></div>
                <div className="settings-info-row"><span>Version / schéma</span><b>{preview.summary.appVersion} / {preview.summary.schemaVersion}</b></div>
                {preview.summary.logDateRange && <div className="settings-info-row"><span>Période du journal</span><b>{preview.summary.logDateRange[0]} au {preview.summary.logDateRange[1]}</b></div>}
                {Object.entries(LABELS).map(([key, label]) => (
                  <div className="settings-info-row" key={key}><span>{label}</span><b>{preview.summary.counts[key] ?? 0}</b></div>
                ))}
                <div className="settings-danger-note">Attention : les données du compte actuellement ouvert sur cet appareil seront remplacées par celles du fichier. Une sauvegarde de sécurité sera créée juste avant.</div>
                <label className="chk"><input type="checkbox" checked={confirm} onChange={(event) => setConfirm(event.target.checked)} />J’ai compris que cette restauration remplace les données de ce compte sur cet appareil.</label>
                <div className="settings-action-row">
                  <button type="button" className="secondary-button" disabled={busy} onClick={() => void doExport()}>Exporter d’abord</button>
                  <button type="button" className="danger-button" disabled={busy || !confirm} onClick={() => void doRestore()}>Restaurer</button>
                </div>
              </div>
            )}
          </div>
        </details>

        {safety.length > 0 && (
          <details className="settings-accordion">
            <summary>
              <span className="settings-icon">◷</span>
              <span className="settings-summary-copy"><b>Sauvegardes de sécurité</b><small>{safety.length} copie(s) conservée(s) sur cet appareil</small></span>
              <span className="settings-chevron">⌄</span>
            </summary>
            <div className="settings-accordion-body">
              {safety.map((item) => (
                <div className="settings-info-row" key={item.id}>
                  <span>{fmt(item.createdAt)} · {item.reason}</span>
                  <button type="button" className="secondary-button compact" onClick={() => void downloadSafety(item.id, item.createdAt)}>Exporter</button>
                </div>
              ))}
              <p className="hint">Ces copies permettent de revenir en arrière après une restauration. Elles ne remplacent pas une sauvegarde conservée ailleurs.</p>
            </div>
          </details>
        )}

        <details className="settings-accordion">
          <summary>
            <span className="settings-icon">⌘</span>
            <span className="settings-summary-copy"><b>Stockage et compatibilité</b><small>Informations sur cet appareil et installation mobile</small></span>
            <span className="settings-chevron">⌄</span>
          </summary>
          <div className="settings-accordion-body">
            <div className="settings-info-row"><span>Version de Nutri-Local</span><b>{APP_VERSION}</b></div>
            <div className="settings-info-row"><span>Mode d’ouverture</span><b>{standalone ? 'Application installée' : 'Navigateur web'}</b></div>
            <div className="settings-info-row"><span>Stockage local persistant</span><b>{persisted ?? 'Vérification…'}{info?.persisted === false ? ' · non garanti' : ''}</b></div>
            <div className="settings-info-row"><span>Espace utilisé / disponible</span><b>{mb(info?.usageBytes ?? null)} / {mb(info?.quotaBytes ?? null)}</b></div>
            <div className="settings-info-row"><span>Ouvertures sur cet appareil</span><b>{openCount}</b></div>
            <div className="settings-info-row"><span>Dernière restauration</span><b>{fmt(lastRestore)}</b></div>
            {isIos() && !standalone && <div className="settings-inline-note">Pour installer Nutri-Local sur iPhone : dans Safari, touche Partager puis « Sur l’écran d’accueil ». Ouvre ensuite l’application avec son icône. Safari et l’application installée peuvent avoir des stockages locaux distincts, mais ton compte synchronise tes données.</div>}
            <p className="hint">Les données sont associées à ton compte et synchronisées en ligne. Une copie locale permet de continuer à utiliser l’application hors connexion. Le stockage local du navigateur n’est pas chiffré au repos.</p>
          </div>
        </details>
      </div>
      {msg && <div className="settings-feedback" role="status">{msg}</div>}
    </section>
  );
}
