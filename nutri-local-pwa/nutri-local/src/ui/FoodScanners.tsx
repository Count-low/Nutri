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
