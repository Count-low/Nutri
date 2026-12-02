import { useState } from 'react';
import { parseNutritionLabel, prepareNutritionImages, scoreNutritionRead, type ScannedLabelNutrition } from './nutritionLabelOcr.ts';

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
    if (file.size === 0) {
      onError('Le fichier sélectionné est vide. Choisis une autre photographie.');
      return;
    }

    setBusy(true);
    setProgress(0);
    setStatus('Préparation de la photographie…');
    onError('');

    let terminateWorker: (() => Promise<void>) | null = null;
    let preparedCanvases: HTMLCanvasElement[] = [];
    try {
      const images = await prepareNutritionImages(file);
      preparedCanvases = [images.enhanced, images.threshold];
      const { createWorker, PSM } = await import('tesseract.js');
      let phase = 0;
      const worker = await createWorker('fra', 1, {
        logger: message => {
          if (typeof message.progress === 'number') {
            const bounded = Math.max(0, Math.min(1, message.progress));
            setProgress(Math.round((phase + bounded) * 50));
          }
          if (message.status) {
            setStatus(message.status === 'recognizing text'
              ? phase === 0 ? 'Lecture de l’étiquette…' : 'Amélioration de la lecture…'
              : 'Préparation du moteur de reconnaissance…');
          }
        },
      });
      terminateWorker = () => worker.terminate();

      await worker.setParameters({
        tessedit_pageseg_mode: PSM.AUTO,
        preserve_interword_spaces: '1',
        user_defined_dpi: '300',
      });

      const first = await worker.recognize(images.enhanced);
      let bestText = first.data.text ?? '';
      let bestConfidence = typeof first.data.confidence === 'number' ? first.data.confidence : 0;
      let best = parseNutritionLabel(bestText);
      let bestScore = scoreNutritionRead(best, bestConfidence);
      const firstCoreValueCount = [best.kcal, best.protein, best.carbs, best.fat].filter(value => value !== null).length;

      if (firstCoreValueCount < 4 || bestConfidence < 72) {
        phase = 1;
        setProgress(Math.max(50, progress));
        setStatus('Vérification avec un second traitement de l’image…');
        await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
        const second = await worker.recognize(images.threshold);
        const secondText = second.data.text ?? '';
        const secondConfidence = typeof second.data.confidence === 'number' ? second.data.confidence : 0;
        const secondNutrition = parseNutritionLabel(secondText);
        const secondScore = scoreNutritionRead(secondNutrition, secondConfidence);
        if (secondScore > bestScore) {
          best = secondNutrition;
          bestText = secondText;
          bestConfidence = secondConfidence;
          bestScore = secondScore;
        }
      }

      if ([best.kcal, best.protein, best.carbs, best.fat].every(value => value === null)) {
        throw new Error('Je n’ai pas réussi à lire les principales valeurs. Essaie une photo plus nette, bien cadrée et avec le tableau nutritionnel complet.');
      }

      onRead({ ...best, rawText: bestText });
      setProgress(100);
      setStatus('Lecture terminée : vérifie les valeurs proposées avant de les enregistrer.');
    } catch (error) {
      onError(error instanceof Error ? error.message : 'La lecture de l’étiquette a échoué.');
      setStatus('');
    } finally {
      for (const canvas of preparedCanvases) {
        canvas.width = 0;
        canvas.height = 0;
      }
      if (terminateWorker) {
        try {
          await terminateWorker();
        } catch {
          // Le résultat OCR ne doit pas être perdu si l’arrêt du worker échoue.
        }
      }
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
