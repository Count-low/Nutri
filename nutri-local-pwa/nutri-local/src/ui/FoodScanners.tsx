import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { BarcodeFormat, BrowserMultiFormatReader } from '@zxing/browser';
import { normalizeBarcodeInput } from '../data/off/search.ts';

interface BarcodeScannerProps {
  onCode: (code: string) => void;
  onError: (message: string) => void;
}

type CameraFocusCapabilities = MediaTrackCapabilities & {
  focusMode?: string[];
  pointsOfInterest?: Array<{ x: number; y: number }>;
};

type CameraFocusConstraints = MediaTrackConstraintSet & {
  focusMode?: string;
  pointsOfInterest?: Array<{ x: number; y: number }>;
};

const SCAN_FRAME_WIDTH = 0.88;
const SCAN_FRAME_ASPECT = 3.2;

export function BarcodeScanner({ onCode, onError }: BarcodeScannerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const readerRef = useRef<BrowserMultiFormatReader | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const focusTimerRef = useRef<number | null>(null);
  const pendingCodeRef = useRef<string | null>(null);

  const [scanning, setScanning] = useState(false);
  const [starting, setStarting] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [countdown, setCountdown] = useState<number | null>(null);
  const [videoAspectRatio, setVideoAspectRatio] = useState('4 / 3');
  const [focusMarker, setFocusMarker] = useState<{ x: number; y: number } | null>(null);

  const stopCamera = () => {
    if (scanTimerRef.current !== null) {
      window.clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (focusTimerRef.current !== null) {
      window.clearTimeout(focusTimerRef.current);
      focusTimerRef.current = null;
    }

    readerRef.current = null;
    pendingCodeRef.current = null;

    const video = videoRef.current;
    const stream = video?.srcObject;
    if (stream instanceof MediaStream) {
      stream.getTracks().forEach(track => track.stop());
      video.srcObject = null;
    }

    setFocusMarker(null);
    setCountdown(null);
    setScanning(false);
    setStarting(false);
  };

  useEffect(() => () => {
    if (scanTimerRef.current !== null) window.clearTimeout(scanTimerRef.current);
    if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current);
    readerRef.current = null;
    const video = videoRef.current;
    const stream = video?.srcObject;
    if (stream instanceof MediaStream) {
      stream.getTracks().forEach(track => track.stop());
    }
  }, []);

  useEffect(() => {
    if (countdown === null) return;

    if (countdown > 0) {
      const timer = window.setTimeout(
        () => setCountdown(value => value === null ? null : value - 1),
        1000,
      );
      return () => window.clearTimeout(timer);
    }

    const timer = window.setTimeout(() => {
      const code = pendingCodeRef.current;
      pendingCodeRef.current = null;
      stopCamera();
      if (code) {
        onError('');
        onCode(code);
      }
    }, 180);

    return () => window.clearTimeout(timer);
  }, [countdown]);

  const configureContinuousFocus = (track: MediaStreamTrack) => {
    if (typeof track.getCapabilities !== 'function') return;
    const capabilities = track.getCapabilities() as CameraFocusCapabilities;
    if (!capabilities.focusMode?.includes('continuous')) return;

    const focus: CameraFocusConstraints = { focusMode: 'continuous' };
    void track.applyConstraints({ advanced: [focus] }).catch(() => undefined);
  };

  const focusAtPoint = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!scanning || countdown !== null) return;

    const video = videoRef.current;
    const stream = video?.srcObject;
    if (!(stream instanceof MediaStream)) return;

    const track = stream.getVideoTracks()[0];
    if (!track) return;

    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    setFocusMarker({ x, y });

    if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current);
    focusTimerRef.current = window.setTimeout(() => setFocusMarker(null), 900);

    if (typeof track.getCapabilities !== 'function') return;
    const capabilities = track.getCapabilities() as CameraFocusCapabilities;
    const focus: CameraFocusConstraints = {};

    if (capabilities.focusMode?.includes('single-shot')) {
      focus.focusMode = 'single-shot';
    } else if (capabilities.focusMode?.includes('continuous')) {
      focus.focusMode = 'continuous';
    }

    if (capabilities.pointsOfInterest) {
      focus.pointsOfInterest = [{ x, y }];
    }

    if (Object.keys(focus).length > 0) {
      void track.applyConstraints({ advanced: [focus] }).catch(() => undefined);
    }
  };

  const startCamera = async () => {
    if (!videoRef.current || starting || scanning) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      onError('La caméra n’est pas disponible dans ce navigateur. Tu peux saisir le numéro du code-barres manuellement.');
      return;
    }

    setStarting(true);
    onError('');
    pendingCodeRef.current = null;
    setCountdown(null);

    try {
      const reader = new BrowserMultiFormatReader();
      reader.possibleFormats = [
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A,
        BarcodeFormat.UPC_E,
      ];
      readerRef.current = reader;

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30, max: 30 },
        },
        audio: false,
      });

      const video = videoRef.current;
      if (!video) {
        stream.getTracks().forEach(track => track.stop());
        readerRef.current = null;
        return;
      }

      video.srcObject = stream;
      await video.play();

      const track = stream.getVideoTracks()[0];
      if (track) configureContinuousFocus(track);

      setScanning(true);
      setStarting(false);

      const scanNextFrame = () => {
        if (readerRef.current !== reader || pendingCodeRef.current) return;

        const currentVideo = videoRef.current;
        const canvas = canvasRef.current;
        if (
          !currentVideo ||
          !canvas ||
          currentVideo.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
          !currentVideo.videoWidth ||
          !currentVideo.videoHeight
        ) {
          scanTimerRef.current = window.setTimeout(scanNextFrame, 220);
          return;
        }

        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) {
          stopCamera();
          onError('Le navigateur ne permet pas de traiter l’image de la caméra. Tu peux saisir le code manuellement.');
          return;
        }

        const sourceWidth = currentVideo.videoWidth;
        const sourceHeight = currentVideo.videoHeight;
        const regionWidth = Math.max(1, Math.round(sourceWidth * SCAN_FRAME_WIDTH));
        const regionHeight = Math.min(
          sourceHeight,
          Math.max(1, Math.round(regionWidth / SCAN_FRAME_ASPECT)),
        );
        const sourceX = Math.round((sourceWidth - regionWidth) / 2);
        const sourceY = Math.round((sourceHeight - regionHeight) / 2);

        canvas.width = regionWidth;
        canvas.height = regionHeight;
        context.drawImage(
          currentVideo,
          sourceX,
          sourceY,
          regionWidth,
          regionHeight,
          0,
          0,
          regionWidth,
          regionHeight,
        );

        try {
          const result = reader.decodeFromCanvas(canvas);
          const code = normalizeBarcodeInput(result.getText());

          if (code) {
            pendingCodeRef.current = code;
            setCountdown(3);
            onError('');
          } else {
            stopCamera();
            onError('Le code a été détecté, mais sa valeur ne contient pas 8 à 14 chiffres exploitables. Essaie de mieux centrer les barres dans le cadre.');
            return;
          }
        } catch {
          // L'absence de code dans une image est normale : on analyse l'image suivante.
        }

        if (readerRef.current === reader && !pendingCodeRef.current) {
          scanTimerRef.current = window.setTimeout(scanNextFrame, 180);
        }
      };

      scanTimerRef.current = window.setTimeout(scanNextFrame, 100);
    } catch (error) {
      stopCamera();
      onError(
        error instanceof Error
          ? 'Impossible d’ouvrir ou de démarrer la caméra : ' + error.message
          : 'Impossible d’ouvrir la caméra. Vérifie les autorisations du navigateur.',
      );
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
    stopCamera();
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

    <div
      className="barcode-camera-stage"
      style={{ aspectRatio: videoAspectRatio, display: scanning || starting ? 'block' : 'none' }}
      onPointerDown={focusAtPoint}
      aria-label="Aperçu de la caméra. Touchez l’image pour tenter une mise au point."
    >
      <video
        ref={videoRef}
        className="barcode-video"
        muted
        playsInline
        autoPlay
        onLoadedMetadata={event => {
          const video = event.currentTarget;
          if (video.videoWidth && video.videoHeight) {
            setVideoAspectRatio(video.videoWidth + ' / ' + video.videoHeight);
          }
        }}
        aria-label="Aperçu de la caméra pour scanner un code-barres"
      />
      {scanning && <>
        <div className="barcode-scan-frame" aria-hidden="true">
          <span>PLACE LE CODE DANS CE CADRE</span>
        </div>
        <p className="barcode-scan-hint">Touchez l’aperçu pour demander la mise au point</p>
        {focusMarker && <span
          className="barcode-focus-marker"
          style={{ left: (focusMarker.x * 100) + '%', top: (focusMarker.y * 100) + '%' }}
          aria-hidden="true"
        />}
      </>}
      {countdown !== null && <div className="barcode-countdown" role="status" aria-live="polite">
        <span className="barcode-countdown-dial">
          <svg viewBox="0 0 44 44" aria-hidden="true">
            <circle className="barcode-countdown-track" cx="22" cy="22" r="18" />
            <circle className="barcode-countdown-progress" cx="22" cy="22" r="18" />
          </svg>
          <b>{countdown === 0 ? '✓' : countdown}</b>
        </span>
        <span>Code détecté · validation…</span>
      </div>}
      <canvas ref={canvasRef} className="barcode-decode-canvas" aria-hidden="true" />
    </div>

    <div className="scanner-manual-row">
      <label htmlFor="manual-barcode">Ou saisir le numéro du code-barres</label>
      <div>
        <input id="manual-barcode" inputMode="numeric" autoComplete="off" value={manualCode} onChange={event => setManualCode(event.target.value)} placeholder="Ex. 3017620422003" maxLength={24}/>
        <button type="button" className="secondary-button" onClick={submitManual}>Rechercher</button>
      </div>
    </div>
  </div>;
}
