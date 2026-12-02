import assert from 'node:assert/strict';
import { parseNutritionLabel } from '../src/ui/nutritionLabelOcr.ts';

const standard = parseNutritionLabel([
  'Valeurs nutritionnelles moyennes pour 100 g',
  'Énergie 1527 kJ / 361 kcal',
  'Matières grasses 1,3 g',
  'dont acides gras saturés 0,4 g',
  'Glucides 72 g',
  'dont sucres 1,2 g',
  'Fibres alimentaires 3,5 g',
  'Protéines 12 g',
  'Sel 0,02 g',
].join('\n'));

assert.equal(standard.kcal, 361);
assert.equal(standard.fat, 1.3, 'La ligne lipides doit rester lue même si la ligne saturés suit.');
assert.equal(standard.carbs, 72);
assert.equal(standard.fiber, 3.5);
assert.equal(standard.protein, 12);

const twoColumns = parseNutritionLabel([
  'Valeurs nutritionnelles par portion 30 g pour 100 g',
  'Énergie 114 kJ / 27 kcal 380 kJ / 90 kcal',
  'Matières grasses 0,2 g 0,7 g',
  'Glucides 4,0 g 13,3 g',
  'Protéines 3,0 g 10 g',
  'Fibres 0,5 g 1,7 g',
].join('\n'));

assert.equal(twoColumns.kcal, 90, 'La colonne pour 100 g doit être préférée à la portion.');
assert.equal(twoColumns.fat, 0.7);
assert.equal(twoColumns.carbs, 13.3);
assert.equal(twoColumns.protein, 10);
assert.equal(twoColumns.fiber, 1.7);

const english = parseNutritionLabel([
  'Nutrition facts per 100 g',
  'Energy 1680 kJ / 402 kcal',
  'Total fat 9.5 g',
  'Carbohydrates 48 g',
  'Protein 22 g',
  'Dietary fiber 6 g',
].join('\n'));

assert.equal(english.kcal, 402);
assert.equal(english.fat, 9.5);
assert.equal(english.carbs, 48);
assert.equal(english.protein, 22);
assert.equal(english.fiber, 6);

const kJOnly = parseNutritionLabel([
  'Énergie pour 100 g',
  '1255 kJ',
  'Matières grasses 2 g',
  'Glucides 55 g',
  'Protéines 8 g',
].join('\n'));

assert.equal(kJOnly.kcal, 300, 'Une énergie exprimée uniquement en kJ doit être convertie en kcal.');

console.log('Tests du parseur nutritionnel réussis.');
