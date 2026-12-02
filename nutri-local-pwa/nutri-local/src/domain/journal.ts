import { req, read, type Writer } from '../data/idb/writer.ts';
import { newId } from './ids.ts';
import { todayLocal } from './dates.ts';

export interface Nutrition {
  kcal: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  fiber: number | null;
}
export interface IngredientSnapshot {
  foodId: string;
  name: string;
  quantity_g: number;
  nutrition: Nutrition;
}
export interface FoodRow {
  id: string;
  kind: 'ingredient' | 'recipe';
  name: string;
  brand?: string | null;
  basis: 'g' | 'ml';
  kcal_100: number | null;
  protein_100: number | null;
  carbs_100: number | null;
  fat_100: number | null;
  fiber_100: number | null;
  origin: 'manual' | 'off_copy' | 'reference_copy';
  origin_ref?: string | null;
  is_favorite: number;
  notes?: string | null;
  ingredients?: IngredientSnapshot[];
  total_weight_g?: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}
export interface CategoryRow {
  id: string;
  name: string;
  position: number;
  is_default: number;
  archived_at: string | null;
  created_at: string;
}
export interface LogRow {
  id: string;
  log_date: string;
  eaten_at: string;
  category_id: string;
  user_food_id: string;
  food_id: null;
  quantity: number;
  snap_name: string;
  snap_basis: 'g';
  snap_source: 'user';
  snap_kcal_100: number | null;
  snap_protein_100: number | null;
  snap_carbs_100: number | null;
  snap_fat_100: number | null;
  snap_fiber_100: number | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

const iso = () => new Date().toISOString();
const validN = (n: number | null) => n === null || (Number.isFinite(n) && n >= 0);
const foodNutrition = (f: FoodRow): Nutrition => ({
  kcal: f.kcal_100, protein: f.protein_100, carbs: f.carbs_100, fat: f.fat_100, fiber: f.fiber_100,
});

export const emptyNutrition = (): Nutrition => ({ kcal: null, protein: null, carbs: null, fat: null, fiber: null });

export function nutritionFor(n: Nutrition, grams: number): Nutrition {
  const scale = grams / 100;
  return {
    kcal: n.kcal === null ? null : n.kcal * scale,
    protein: n.protein === null ? null : n.protein * scale,
    carbs: n.carbs === null ? null : n.carbs * scale,
    fat: n.fat === null ? null : n.fat * scale,
    fiber: n.fiber === null ? null : n.fiber * scale,
  };
}

export function sumNutrition(values: Nutrition[]): Nutrition {
  const keys: (keyof Nutrition)[] = ['kcal', 'protein', 'carbs', 'fat', 'fiber'];
  const out = emptyNutrition();
  for (const k of keys) {
    const present = values.map(v => v[k]);
    out[k] = present.every(v => v !== null) ? present.reduce<number>((a, v) => a + (v ?? 0), 0) : null;
  }
  return out;
}

export function recipeNutrition(ingredients: IngredientSnapshot[], totalWeight: number): Nutrition {
  if (!Number.isFinite(totalWeight) || totalWeight <= 0) return emptyNutrition();
  const totals = sumNutrition(ingredients.map(i => nutritionFor(i.nutrition, i.quantity_g)));
  const out = emptyNutrition();
  for (const k of Object.keys(out) as (keyof Nutrition)[]) {
    out[k] = totals[k] === null ? null : (totals[k]! / totalWeight) * 100;
  }
  return out;
}

export async function listFoods(db: IDBDatabase): Promise<FoodRow[]> {
  return read(db, ['user_foods'], async tx => {
    const rows = await req(tx.objectStore('user_foods').getAll()) as FoodRow[];
    return rows.filter(r => !r.archived_at).sort((a,b) => b.created_at.localeCompare(a.created_at) || a.name.localeCompare(b.name, 'fr'));
  });
}

export async function saveIngredient(writer: Writer, input: {
  name: string;
  brand?: string;
  basis: 'g'|'ml';
  nutrition: Nutrition;
  origin?: FoodRow['origin'];
  originRef?: string | null;
  notes?: string | null;
}): Promise<FoodRow> {
  const name = input.name.trim();
  if (!name) throw new Error('Donne un nom à cet ingrédient.');
  if (Object.values(input.nutrition).some(n => !validN(n))) throw new Error('Les valeurs nutritionnelles doivent être positives ou laissées vides.');
  if (input.nutrition.kcal === null) throw new Error('La valeur énergétique (kcal pour 100 g) est obligatoire.');
  const origin = input.origin ?? 'manual';
  const originRef = input.originRef ?? null;
  const now = iso();
  const row: FoodRow = {
    id: newId(), kind: 'ingredient', name, brand: input.brand?.trim() || null, basis: input.basis,
    kcal_100: input.nutrition.kcal, protein_100: input.nutrition.protein, carbs_100: input.nutrition.carbs,
    fat_100: input.nutrition.fat, fiber_100: input.nutrition.fiber,
    origin, origin_ref: originRef, is_favorite: 0, notes: input.notes ?? null,
    created_at: now, updated_at: now, archived_at: null,
  };
  await writer.write(['user_foods'], async tx => {
    const store = tx.objectStore('user_foods');
    if (originRef) {
      const existing = (await req(store.getAll())) as FoodRow[];
      if (existing.some(item => !item.archived_at && item.origin_ref === originRef)) {
        throw new Error('Cet aliment est déjà enregistré dans tes ingrédients.');
      }
    }
    store.add(row);
  });
  return row;
}

export async function archiveFood(writer: Writer, foodId: string): Promise<void> {
  await writer.write(['user_foods'], async tx => {
    const store = tx.objectStore('user_foods');
    const food = await req(store.get(foodId)) as FoodRow | undefined;
    if (food && !food.archived_at) {
      store.put({ ...food, archived_at: iso(), updated_at: iso() });
    }
  });
}

export async function saveRecipe(writer: Writer, nameInput: string, ingredients: IngredientSnapshot[]): Promise<FoodRow> {
  const name = nameInput.trim();
  if (!name) throw new Error('Donne un nom à la recette.');
  if (ingredients.length < 1) throw new Error('Ajoute au moins un ingrédient.');
  if (ingredients.some(i => !Number.isFinite(i.quantity_g) || i.quantity_g <= 0)) throw new Error('Chaque ingrédient doit avoir une quantité positive.');
  const weight = ingredients.reduce((a, i) => a + i.quantity_g, 0);
  const n = recipeNutrition(ingredients, weight);
  if (n.kcal === null) throw new Error('La recette ne peut pas être calculée : il manque une valeur kcal pour un ingrédient.');
  const now = iso();
  const row: FoodRow = {
    id: newId(), kind: 'recipe', name, basis: 'g',
    kcal_100: n.kcal, protein_100: n.protein, carbs_100: n.carbs, fat_100: n.fat, fiber_100: n.fiber,
    origin: 'manual', origin_ref: null, is_favorite: 0, ingredients: ingredients.map(i => ({...i})),
    total_weight_g: weight, notes: null, created_at: now, updated_at: now, archived_at: null,
  };
  await writer.write(['user_foods'], tx => { tx.objectStore('user_foods').add(row); });
  return row;
}

export async function listCategories(db: IDBDatabase): Promise<CategoryRow[]> {
  return read(db, ['meal_categories'], async tx => {
    const rows = await req(tx.objectStore('meal_categories').getAll()) as CategoryRow[];
    return rows.filter(r => !r.archived_at).sort((a,b) => a.position - b.position);
  });
}

export async function addCategory(writer: Writer, nameInput: string): Promise<CategoryRow> {
  const name = nameInput.trim();
  if (!name) throw new Error('Donne un nom à cette catégorie.');
  const now = iso();
  const row: CategoryRow = { id: newId(), name, position: Date.now(), is_default: 0, archived_at: null, created_at: now };
  await writer.write(['meal_categories'], async tx => {
    const rows = await req(tx.objectStore('meal_categories').getAll()) as CategoryRow[];
    if (rows.some(r => !r.archived_at && r.name.trim().toLocaleLowerCase('fr') === name.toLocaleLowerCase('fr'))) {
      throw new Error('Cette catégorie existe déjà.');
    }
    tx.objectStore('meal_categories').add(row);
  });
  return row;
}

export async function addFoodLog(writer: Writer, food: FoodRow, categoryId: string, date: string, time: string, grams: number): Promise<LogRow> {
  if (!Number.isFinite(grams) || grams <= 0 || grams > 100000) throw new Error('La quantité doit être supérieure à 0 g.');
  const now = iso();
  const row: LogRow = {
    id: newId(), log_date: date, eaten_at: time, category_id: categoryId, user_food_id: food.id, food_id: null,
    quantity: grams, snap_name: food.name, snap_basis: 'g', snap_source: 'user',
    snap_kcal_100: food.kcal_100, snap_protein_100: food.protein_100, snap_carbs_100: food.carbs_100,
    snap_fat_100: food.fat_100, snap_fiber_100: food.fiber_100,
    created_at: now, updated_at: now, deleted_at: null,
  };
  await writer.write(['food_log_entries'], tx => { tx.objectStore('food_log_entries').add(row); });
  return row;
}

export async function listLogForDate(db: IDBDatabase, date: string): Promise<LogRow[]> {
  return read(db, ['food_log_entries'], async tx => {
    const rows = await req(tx.objectStore('food_log_entries').index('by_date').getAll(date)) as LogRow[];
    return rows.filter(r => !r.deleted_at).sort((a,b) => a.eaten_at.localeCompare(b.eaten_at) || a.created_at.localeCompare(b.created_at));
  });
}

export async function deleteLogEntry(writer: Writer, row: LogRow): Promise<void> {
  await writer.write(['food_log_entries'], async tx => {
    const store = tx.objectStore('food_log_entries');
    const current = await req(store.get(row.id)) as LogRow | undefined;
    if (current && !current.deleted_at) store.put({ ...current, deleted_at: iso(), updated_at: iso() });
  });
}

export async function setGoals(writer: Writer, date: string, input: Nutrition & { calories: number }): Promise<void> {
  if (!Number.isFinite(input.calories) || input.calories < 0) throw new Error('Objectif calories invalide.');
  const row = {
    id: newId(), valid_from: date, calories_kcal: input.calories,
    protein_g: input.protein, carbs_g: input.carbs, fat_g: input.fat, fiber_g: input.fiber,
    method: 'manual', created_at: iso(),
  };
  await writer.write(['nutrition_goals'], tx => { tx.objectStore('nutrition_goals').add(row); });
}

export async function goalsForDate(db: IDBDatabase, date: string) {
  return read(db, ['nutrition_goals'], async tx => {
    const rows = await req(tx.objectStore('nutrition_goals').getAll()) as Array<{valid_from:string; calories_kcal:number|null; protein_g:number|null; carbs_g:number|null; fat_g:number|null; fiber_g:number|null; created_at:string}>;
    return rows.filter(r => r.valid_from <= date).sort((a,b) => b.valid_from.localeCompare(a.valid_from) || b.created_at.localeCompare(a.created_at))[0] ?? null;
  });
}

export const today = () => todayLocal();
export const valuesFromFood = foodNutrition;
