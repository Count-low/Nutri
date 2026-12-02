import { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { normalizeBarcodeInput } from '../data/off/search.ts';

interface BarcodeScannerProps {
  onCode: (code: string) => void;
  onError: (message: string) => void;
}

export interface ScannedLabelNutrition {
  kcal: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  fiber: number | null;
  rawText: string;
}

export function BarcodeScanner({ onCode, onError }: BarcodeScannerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<{ stop: () => void } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [starting, setStarting] = useState(false);
  const [manualCode, setManualCode] = useState('');

  const stopCamera = () => {
    controlsRef.current?.stop();
    controlsRef.current = null;
    const video = videoRef.current;
    if (video?.srcObject instanceof MediaStream) {
      video.srcObject.getTracks().forEach(track => track.stop());
      video.srcObject = null;
    }
    setScanning(false);
    setStarting(false);
  };

  useEffect(() => () => {
    controlsRef.current?.stop();
    const video = videoRef.current;
    if (video?.srcObject instanceof MediaStream) video.srcObject.getTracks().forEach(track => track.stop());
  }, []);

  const startCamera = async () => {
    if (!videoRef.current || starting || scanning) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      onError('La caméra n’est pas disponible dans ce navigateur. Tu peux saisir le numéro du code-barres manuellement.');
      return;
    }
    setStarting(true);
    try {
      const reader = new BrowserMultiFormatReader();
      const controls = await reader.decodeFromConstraints(
        { video: { facingMode: { ideal: 'environment' } }, audio: false },
        videoRef.current,
        (result, _error, callbackControls) => {
          if (!result) return;
          const rawValue = result.getText();
          const format = String(result.getBarcodeFormat());
          const code = normalizeBarcodeInput(rawValue);
          const supportedFormats = ['EAN_13', 'EAN_8', 'UPC_A', 'UPC_E'];
          callbackControls.stop();
          controlsRef.current = null;
          setScanning(false);
          setStarting(false);
          if (!supportedFormats.includes(format)) {
            onError('Le lecteur a détecté un code de type ' + format + ', pas un code-barres alimentaire EAN/UPC. Cadre les barres noires et blanches du produit.');
          } else if (code) {
            onError('');
            onCode(code);
          } else {
            onError('Le code-barres a été détecté (' + format + '), mais sa valeur ne contient pas 8 à 14 chiffres exploitables. Essaie de rapprocher la caméra et de stabiliser le paquet.');
          }
        },
      );
      controlsRef.current = controls;
      setScanning(true);
    } catch (error) {
      setScanning(false);
      onError(error instanceof Error ? 'Impossible d’ouvrir la caméra : ' + error.message : 'Impossible d’ouvrir la caméra. Vérifie les autorisations de Safari.');
    } finally {
      setStarting(false);
    }
  };

  const submitManual = () => {
    const code = normalizeBarcodeInput(manualCode);
    if (!code) {
      onError('Code invalide : saisis un code EAN/UPC composé de 8 à 14 chiffres. Les espaces et tirets sont acceptés.');
      return;
    }
    onError('');
    onCode(code);
  };

  return <div className="scanner-panel">
    <div className="scanner-camera-actions">
      {!scanning
        ? <button type="button" className="primary-button" disabled={starting} onClick={() => void startCamera()}>{starting ? 'Ouverture de la caméra…' : 'Activer la caméra'}</button>
        : <button type="button" className="secondary-button" onClick={stopCamera}>Arrêter le scan</button>}
      <span>Caméra arrière recommandée · EAN-13, EAN-8 et UPC</span>
    </div>
    <video ref={videoRef} className="barcode-video" style={{display: scanning || starting ? 'block' : 'none'}} muted playsInline autoPlay aria-label="Aperçu de la caméra pour scanner un code-barres"/>
    <div className="scanner-manual-row">
      <label htmlFor="manual-barcode">Ou saisir le numéro du code-barres</label>
      <div>
        <input id="manual-barcode" inputMode="numeric" autoComplete="off" value={manualCode} onChange={event => setManualCode(event.target.value)} placeholder="Ex. 3017620422003" maxLength={24}/>
        <button type="button" className="secondary-button" onClick={submitManual}>Rechercher</button>
      </div>
    </div>
  </div>;
}

function readValue(line: string, label: RegExp): number | null {
  if (!label.test(line)) return null;
  if (/satur|sature|saturés|satures|dont acides gras/i.test(line)) return null;
  const match = line.match(/(\d{1,4}(?:[,.]\d{1,3})?)/);
  if (!match) return null;
  const token = match[1];
  if (!token) return null;
  const value = Number(token.replace(',', '.'));
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function parseNutritionLabel(rawText: string): ScannedLabelNutrition {
  const lines = rawText.split(/\r?\n/).map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const find = (pattern: RegExp) => {
    for (const line of lines) {
      const value = readValue(line, pattern);
      if (value !== null) return value;
    }
    return null;
  };

  let kcal: number | null = null;
  for (const line of lines) {
    if (!/kcal/i.test(line)) continue;
    const match = line.match(/(\d{1,4}(?:[,.]\d{1,3})?)\s*kcal/i);
    if (match) {
      const token = match[1];
      if (!token) continue;
      const value = Number(token.replace(',', '.'));
      if (Number.isFinite(value)) { kcal = value; break; }
    }
  }
  if (kcal === null) {
    for (const line of lines) {
      if (!/énergie|energie|energy/i.test(line) || !/kj/i.test(line)) continue;
      const match = line.match(/(\d{1,5}(?:[,.]\d{1,2})?)\s*kJ/i);
      if (match) {
        const token = match[1];
        if (!token) continue;
        const value = Number(token.replace(',', '.')) / 4.184;
        if (Number.isFinite(value)) { kcal = Math.round(value * 10) / 10; break; }
      }
    }
  }

  return {
    kcal,
    protein: find(/protéines|proteines|protein/i),
    carbs: find(/glucides|carbohydrates|carbs/i),
    fat: find(/matières grasses|matieres grasses|lipides|total fat|fat\s*:/i),
    fiber: find(/fibres|fibers|fibre/i),
    rawText,
  };
}

interface NutritionLabelScannerProps {
  onRead: (nutrition: ScannedLabelNutrition) => void;
  onError: (message: string) => void;
}

export function NutritionLabelScanner({ onRead, onError }: NutritionLabelScannerProps) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');

  const scanImage = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      onError('Choisis une photo au format image.');
      return;
    }
    setBusy(true);
    setProgress(0);
    setStatus('Chargement du moteur de lecture…');
    onError('');
    try {
      const { createWorker } = await import('tesseract.js');
      const worker = await createWorker('fra', 1, {
        logger: message => {
          if (typeof message.progress === 'number') setProgress(Math.round(message.progress * 100));
          if (message.status) setStatus(message.status === 'recognizing text' ? 'Lecture de l’étiquette…' : 'Préparation de la reconnaissance…');
        },
      });
      try {
        const result = await worker.recognize(file);
        const parsed = parseNutritionLabel(result.data.text);
        if ([parsed.kcal, parsed.protein, parsed.carbs, parsed.fat].every(value => value === null)) {
          throw new Error('Je n’ai pas réussi à lire les principales valeurs. Essaie une photo plus nette, bien cadrée et avec le tableau nutritionnel complet.');
        }
        onRead(parsed);
        setStatus('Lecture terminée : vérifie les valeurs proposées avant de les enregistrer.');
      } finally {
        await worker.terminate();
      }
    } catch (error) {
      onError(error instanceof Error ? error.message : 'La lecture de l’étiquette a échoué.');
      setStatus('');
    } finally {
      setBusy(false);
    }
  };

  return <div className="scanner-panel">
    <label className="scanner-upload">
      <span className="scanner-upload-icon">▧</span>
      <strong>{busy ? 'Lecture en cours…' : 'Photographier ou choisir une étiquette'}</strong>
      <small>Prends une photo nette du tableau nutritionnel, idéalement « pour 100 g ».</small>
      <input type="file" accept="image/*" capture="environment" disabled={busy} onChange={event => {
        const file = event.target.files?.[0];
        if (file) void scanImage(file);
        event.currentTarget.value = '';
      }}/>
    </label>
    {busy && <div className="ocr-progress"><div><span>{status}</span><b>{progress}%</b></div><div className="ocr-progress-track"><span style={{width: progress + '%'}}/></div></div>}
    {!busy && status && <p className="scanner-success">{status}</p>}
    <p className="source-note">La reconnaissance se fait dans le navigateur. Les chiffres lus automatiquement peuvent être inexacts : compare-les toujours à l’emballage avant de les enregistrer.</p>
  </div>;
}
