export interface ScannedLabelNutrition {
  kcal: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  fiber: number | null;
  rawText: string;
}

type NutrientKey = 'protein' | 'carbs' | 'fat' | 'fiber';

const LABELS: Array<{ key: NutrientKey | 'energy'; pattern: string }> = [
  { key: 'energy', pattern: '(?:énergie|energie|energy)' },
  { key: 'protein', pattern: '(?:protéines?|proteines?|proteins?)' },
  { key: 'carbs', pattern: '(?:glucides?|carbohydrates?|carbs?)' },
  { key: 'fat', pattern: '(?:matières?\\s+grasses?|matieres?\\s+grasses?|lipides?|total\\s+fat|fat\\s*:)' },
  { key: 'fiber', pattern: '(?:fibres?(?:\\s+alimentaires?)?|dietary\\s+fiber|fiber)' },
];

const asNumber = (value: string): number | null => {
  const parsed = Number(value.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
};

function preferredColumnIndex(lines: string[]): number {
  const context = lines.slice(0, 8).join(' ');
  const hundred = /(?:pour\s*|per\s*)?100\s*(?:g|ml)\b/i.exec(context);
  if (!hundred || hundred.index === undefined) return 0;
  const before = context.slice(0, hundred.index);
  return /(?:portion|serving)/i.test(before) ? 1 : 0;
}

interface LabelHit {
  key: NutrientKey | 'energy';
  start: number;
  end: number;
}

function labelHits(line: string): LabelHit[] {
  const hits: LabelHit[] = [];
  for (const definition of LABELS) {
    const pattern = new RegExp(definition.pattern, 'gi');
    for (const match of line.matchAll(pattern)) {
      const start = match.index ?? 0;
      if (definition.key === 'fat') {
        const prefix = line.slice(Math.max(0, start - 28), start);
        if (/(?:satur|acides?\s+gras|saturated)/i.test(prefix)) continue;
      }
      hits.push({ key: definition.key, start, end: start + match[0].length });
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

function numericValues(segment: string): number[] {
  const withUnits = Array.from(
    segment.matchAll(/(\d{1,3}(?:[,.]\d{1,3})?)\s*(?:g|gr|grammes?|grams?)\b/gi),
    match => asNumber(match[1] ?? ''),
  ).filter((value): value is number => value !== null);

  if (withUnits.length) return withUnits;

  return Array.from(
    segment.matchAll(/(?:^|[^\d])((?:\d{1,3})(?:[,.]\d{1,3})?)(?=$|[^\d])/g),
    match => asNumber(match[1] ?? ''),
  ).filter((value): value is number => value !== null);
}

function selectColumn(values: number[], columnIndex: number): number | null {
  if (!values.length) return null;
  const candidate = values[columnIndex] ?? values[0] ?? null;
  return candidate !== null && candidate >= 0 ? candidate : null;
}

function readMacronutrient(segment: string, columnIndex: number): number | null {
  const value = selectColumn(numericValues(segment), columnIndex);
  return value !== null && value <= 100 ? value : null;
}

function readEnergy(segment: string, columnIndex: number): number | null {
  const kcalValues = Array.from(
    segment.matchAll(/(\d{1,4}(?:[,.]\d{1,2})?)\s*kcal\b/gi),
    match => asNumber(match[1] ?? ''),
  ).filter((value): value is number => value !== null);
  const kcal = selectColumn(kcalValues, columnIndex);
  if (kcal !== null && kcal <= 950) return kcal;

  const kjValues = Array.from(
    segment.matchAll(/(\d{1,5}(?:[,.]\d{1,2})?)\s*kJ\b/gi),
    match => asNumber(match[1] ?? ''),
  ).filter((value): value is number => value !== null);
  const kj = selectColumn(kjValues, columnIndex);
  if (kj !== null && kj <= 4000) return Math.round((kj / 4.184) * 10) / 10;
  return null;
}

/**
 * Converts OCR text into the five nutrition values currently supported by Nutri.
 * It reads the value immediately associated with each nutrient label and prefers
 * the 100 g / 100 ml column when a serving column is also present.
 */
export function parseNutritionLabel(rawText: string): ScannedLabelNutrition {
  const lines = rawText
    .split(/\r?\n/)
    .map(line => line.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const columnIndex = preferredColumnIndex(lines);
  const result: ScannedLabelNutrition = {
    kcal: null,
    protein: null,
    carbs: null,
    fat: null,
    fiber: null,
    rawText,
  };

  for (const line of lines) {
    const hits = labelHits(line);
    for (let index = 0; index < hits.length; index += 1) {
      const hit = hits[index];
      if (!hit) continue;
      const next = hits[index + 1];
      const segment = line.slice(hit.end, next?.start ?? line.length);

      if (hit.key === 'energy') {
        if (result.kcal === null) result.kcal = readEnergy(segment, columnIndex);
        continue;
      }
      if (result[hit.key] === null) {
        result[hit.key] = readMacronutrient(segment, columnIndex);
      }
    }
  }

  // Some packaging layouts put the number and unit on a line separate from “Énergie”.
  if (result.kcal === null) {
    for (const line of lines) {
      if (!/kcal\b/i.test(line)) continue;
      result.kcal = readEnergy(line, columnIndex);
      if (result.kcal !== null) break;
    }
  }
  if (result.kcal === null) {
    for (const line of lines) {
      if (!/kJ\b/i.test(line)) continue;
      result.kcal = readEnergy(line, columnIndex);
      if (result.kcal !== null) break;
    }
  }

  return result;
}

export interface PreparedNutritionImages {
  enhanced: HTMLCanvasElement;
  threshold: HTMLCanvasElement;
}

interface LoadedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  close?: () => void;
}

async function loadImage(file: File): Promise<LoadedImage> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        close: () => bitmap.close(),
      };
    } catch {
      // Certains formats d’image ne sont pas décodés par createImageBitmap dans tous les navigateurs.
      // L’élément Image constitue une solution de repli.
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('Impossible de décoder cette photographie.'));
      image.src = url;
    });
    return { source: image, width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function percentile(histogram: Uint32Array, total: number, fraction: number): number {
  const target = Math.floor(total * fraction);
  let cumulative = 0;
  for (let value = 0; value < histogram.length; value += 1) {
    cumulative += histogram[value] ?? 0;
    if (cumulative >= target) return value;
  }
  return 255;
}

function otsuThreshold(histogram: Uint32Array, total: number): number {
  let sum = 0;
  for (let value = 0; value < 256; value += 1) sum += value * (histogram[value] ?? 0);

  let backgroundWeight = 0;
  let backgroundSum = 0;
  let maximumVariance = 0;
  let threshold = 160;

  for (let value = 0; value < 256; value += 1) {
    backgroundWeight += histogram[value] ?? 0;
    if (backgroundWeight === 0) continue;
    const foregroundWeight = total - backgroundWeight;
    if (foregroundWeight === 0) break;
    backgroundSum += value * (histogram[value] ?? 0);
    const backgroundMean = backgroundSum / backgroundWeight;
    const foregroundMean = (sum - backgroundSum) / foregroundWeight;
    const variance = backgroundWeight * foregroundWeight * (backgroundMean - foregroundMean) ** 2;
    if (variance > maximumVariance) {
      maximumVariance = variance;
      threshold = value;
    }
  }
  return threshold;
}

/**
 * Upscales small photos, normalizes contrast and prepares a black/white alternative.
 * Both canvases stay in memory only; no image is uploaded to a server.
 */
export async function prepareNutritionImages(file: File): Promise<PreparedNutritionImages> {
  const loaded = await loadImage(file);
  try {
    if (!loaded.width || !loaded.height) throw new Error('La photographie ne contient pas de dimensions exploitables.');

    const longestSide = Math.max(loaded.width, loaded.height);
    const scale = Math.min(1.7, 2600 / longestSide);
    const width = Math.max(1, Math.round(loaded.width * scale));
    const height = Math.max(1, Math.round(loaded.height * scale));

    const sourceCanvas = document.createElement('canvas');
    sourceCanvas.width = width;
    sourceCanvas.height = height;
    const sourceContext = sourceCanvas.getContext('2d', { willReadFrequently: true });
    if (!sourceContext) throw new Error('Le navigateur ne permet pas de préparer cette image.');
    sourceContext.imageSmoothingEnabled = true;
    sourceContext.imageSmoothingQuality = 'high';
    sourceContext.drawImage(loaded.source, 0, 0, width, height);

    const image = sourceContext.getImageData(0, 0, width, height);
    const histogram = new Uint32Array(256);
    const luminance = new Uint8Array(width * height);

    for (let index = 0; index < luminance.length; index += 1) {
      const offset = index * 4;
      const red = image.data[offset] ?? 0;
      const green = image.data[offset + 1] ?? 0;
      const blue = image.data[offset + 2] ?? 0;
      const value = Math.round(0.299 * red + 0.587 * green + 0.114 * blue);
      luminance[index] = value;
      histogram[value] = (histogram[value] ?? 0) + 1;
    }

    const low = percentile(histogram, luminance.length, 0.01);
    const high = percentile(histogram, luminance.length, 0.99);
    const range = Math.max(1, high - low);
    const thresholdValue = otsuThreshold(histogram, luminance.length);
    const enhanced = document.createElement('canvas');
    const threshold = document.createElement('canvas');
    enhanced.width = threshold.width = width;
    enhanced.height = threshold.height = height;

    const enhancedContext = enhanced.getContext('2d');
    const thresholdContext = threshold.getContext('2d');
    if (!enhancedContext || !thresholdContext) throw new Error('Le navigateur ne permet pas de préparer cette image.');

    const enhancedData = enhancedContext.createImageData(width, height);
    const thresholdData = thresholdContext.createImageData(width, height);
    for (let index = 0; index < luminance.length; index += 1) {
      const original = luminance[index] ?? 0;
      const stretched = range > 30 ? Math.max(0, Math.min(255, ((original - low) / range) * 255)) : original;
      const contrast = Math.max(0, Math.min(255, (stretched - 128) * 1.12 + 128));
      const enhancedValue = Math.round(contrast);
      const binaryValue = original >= thresholdValue ? 255 : 0;
      const offset = index * 4;
      enhancedData.data[offset] = enhancedValue;
      enhancedData.data[offset + 1] = enhancedValue;
      enhancedData.data[offset + 2] = enhancedValue;
      enhancedData.data[offset + 3] = 255;
      thresholdData.data[offset] = binaryValue;
      thresholdData.data[offset + 1] = binaryValue;
      thresholdData.data[offset + 2] = binaryValue;
      thresholdData.data[offset + 3] = 255;
    }

    enhancedContext.putImageData(enhancedData, 0, 0);
    thresholdContext.putImageData(thresholdData, 0, 0);
    return { enhanced, threshold };
  } finally {
    loaded.close?.();
  }
}

export function scoreNutritionRead(
  nutrition: ScannedLabelNutrition,
  confidence: number,
): number {
  const values = [nutrition.kcal, nutrition.protein, nutrition.carbs, nutrition.fat, nutrition.fiber];
  const count = values.filter(value => value !== null).length;
  let score = count * 100 + Math.max(0, Math.min(100, confidence)) * 0.5;

  if (nutrition.kcal !== null && nutrition.protein !== null && nutrition.carbs !== null && nutrition.fat !== null) {
    const estimated = nutrition.protein * 4 + nutrition.carbs * 4 + nutrition.fat * 9;
    const difference = Math.abs(nutrition.kcal - estimated) / Math.max(1, nutrition.kcal, estimated);
    if (difference < 0.25) score += 12;
    else if (difference > 0.6) score -= 20;
  }
  return score;
}
