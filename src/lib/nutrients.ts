import type { Food, NutrientKey, Nutrients, Portion } from './database.types'

export type NutrientGroup =
  | 'energy'
  | 'macro'
  | 'carb_sub'
  | 'fat_sub'
  | 'mineral'
  | 'vitamin'
  | 'other'

export interface NutrientDef {
  key: NutrientKey
  label: string
  unit: string // display unit
  dv: number | null // FDA Daily Value (adult), null if none
  group: NutrientGroup
  // Weekly micro-insight direction: 'floor' = aim to reach the DV (flag when
  // consistently low), 'limit' = stay under it (flag when consistently over).
  // null = not surfaced there (macros carry their own targets; no-DV nutrients
  // can't be scored).
  direction: 'floor' | 'limit' | null
  usda: number // USDA FoodData Central nutrient number (for import)
}

// Daily Values per FDA (adults & children 4+). Used for "% DV" displays.
export const NUTRIENTS: NutrientDef[] = [
  { key: 'kcal', label: 'Calories', unit: '', dv: null, group: 'energy', direction: null, usda: 1008 },
  { key: 'protein', label: 'Protein', unit: 'g', dv: 50, group: 'macro', direction: null, usda: 1003 },
  { key: 'carb', label: 'Carbs', unit: 'g', dv: 275, group: 'macro', direction: null, usda: 1005 },
  { key: 'fat', label: 'Fat', unit: 'g', dv: 78, group: 'macro', direction: null, usda: 1004 },
  { key: 'fiber', label: 'Fiber', unit: 'g', dv: 28, group: 'carb_sub', direction: 'floor', usda: 1079 },
  { key: 'sugar', label: 'Total Sugars', unit: 'g', dv: null, group: 'carb_sub', direction: null, usda: 2000 },
  { key: 'added_sugar', label: 'Added Sugars', unit: 'g', dv: 50, group: 'carb_sub', direction: 'limit', usda: 1235 },
  { key: 'sat_fat', label: 'Saturated Fat', unit: 'g', dv: 20, group: 'fat_sub', direction: 'limit', usda: 1258 },
  { key: 'trans_fat', label: 'Trans Fat', unit: 'g', dv: null, group: 'fat_sub', direction: null, usda: 1257 },
  { key: 'cholesterol', label: 'Cholesterol', unit: 'mg', dv: 300, group: 'other', direction: 'limit', usda: 1253 },
  { key: 'sodium', label: 'Sodium', unit: 'mg', dv: 2300, group: 'mineral', direction: 'limit', usda: 1093 },
  { key: 'potassium', label: 'Potassium', unit: 'mg', dv: 4700, group: 'mineral', direction: 'floor', usda: 1092 },
  { key: 'calcium', label: 'Calcium', unit: 'mg', dv: 1300, group: 'mineral', direction: 'floor', usda: 1087 },
  { key: 'iron', label: 'Iron', unit: 'mg', dv: 18, group: 'mineral', direction: 'floor', usda: 1089 },
  { key: 'magnesium', label: 'Magnesium', unit: 'mg', dv: 420, group: 'mineral', direction: 'floor', usda: 1090 },
  { key: 'phosphorus', label: 'Phosphorus', unit: 'mg', dv: 1250, group: 'mineral', direction: 'floor', usda: 1091 },
  { key: 'zinc', label: 'Zinc', unit: 'mg', dv: 11, group: 'mineral', direction: 'floor', usda: 1095 },
  { key: 'copper', label: 'Copper', unit: 'mg', dv: 0.9, group: 'mineral', direction: 'floor', usda: 1098 },
  { key: 'manganese', label: 'Manganese', unit: 'mg', dv: 2.3, group: 'mineral', direction: 'floor', usda: 1101 },
  { key: 'selenium', label: 'Selenium', unit: 'mcg', dv: 55, group: 'mineral', direction: 'floor', usda: 1103 },
  { key: 'vit_a', label: 'Vitamin A', unit: 'mcg', dv: 900, group: 'vitamin', direction: 'floor', usda: 1106 },
  { key: 'vit_c', label: 'Vitamin C', unit: 'mg', dv: 90, group: 'vitamin', direction: 'floor', usda: 1162 },
  { key: 'vit_d', label: 'Vitamin D', unit: 'mcg', dv: 20, group: 'vitamin', direction: 'floor', usda: 1114 },
  { key: 'vit_e', label: 'Vitamin E', unit: 'mg', dv: 15, group: 'vitamin', direction: 'floor', usda: 1109 },
  { key: 'vit_k', label: 'Vitamin K', unit: 'mcg', dv: 120, group: 'vitamin', direction: 'floor', usda: 1185 },
  { key: 'b1', label: 'Thiamin (B1)', unit: 'mg', dv: 1.2, group: 'vitamin', direction: 'floor', usda: 1165 },
  { key: 'b2', label: 'Riboflavin (B2)', unit: 'mg', dv: 1.3, group: 'vitamin', direction: 'floor', usda: 1166 },
  { key: 'b3', label: 'Niacin (B3)', unit: 'mg', dv: 16, group: 'vitamin', direction: 'floor', usda: 1167 },
  { key: 'b6', label: 'Vitamin B6', unit: 'mg', dv: 1.7, group: 'vitamin', direction: 'floor', usda: 1175 },
  { key: 'folate', label: 'Folate', unit: 'mcg', dv: 400, group: 'vitamin', direction: 'floor', usda: 1190 },
  { key: 'b12', label: 'Vitamin B12', unit: 'mcg', dv: 2.4, group: 'vitamin', direction: 'floor', usda: 1178 },
]

export const NUTRIENT_BY_KEY = Object.fromEntries(
  NUTRIENTS.map((n) => [n.key, n]),
) as Record<NutrientKey, NutrientDef>

// USDA nutrient number -> our key, for import mapping.
export const USDA_TO_KEY = Object.fromEntries(
  NUTRIENTS.map((n) => [n.usda, n.key]),
) as Record<number, NutrientKey>

/** Scale a per-serving nutrient set by a multiplier (e.g. servings). */
export function scaleNutrients(n: Nutrients, factor: number): Nutrients {
  const out: Nutrients = {}
  for (const k in n) {
    const key = k as NutrientKey
    const v = n[key]
    if (typeof v === 'number') out[key] = v * factor
  }
  return out
}

/** Round every nutrient amount to the nearest whole number. */
export function roundNutrients(n: Nutrients): Nutrients {
  const out: Nutrients = {}
  for (const k in n) {
    const key = k as NutrientKey
    const v = n[key]
    if (typeof v === 'number') out[key] = Math.round(v)
  }
  return out
}

/** Sum any number of nutrient sets into one. */
export function sumNutrients(sets: Nutrients[]): Nutrients {
  const out: Nutrients = {}
  for (const set of sets) {
    for (const k in set) {
      const key = k as NutrientKey
      const v = set[key]
      if (typeof v === 'number') out[key] = (out[key] ?? 0) + v
    }
  }
  return out
}

/**
 * Display a nutrient amount as text, always rounded to the nearest whole number.
 * A trace amount (e.g. 0.4 mg) shows as "0"; "—"/no-data is decided by the
 * caller, so the two stay distinct.
 */
export function formatNutrient(n: number): string {
  if (!Number.isFinite(n)) return '0'
  return String(Math.round(n))
}

/** Known mass units → grams (exact). Volume/count units aren't here. */
export const MASS_UNIT_GRAMS: Record<string, number> = {
  g: 1,
  gram: 1,
  grams: 1,
  mg: 0.001,
  kg: 1000,
  oz: 28.349523,
  ounce: 28.349523,
  ounces: 28.349523,
  lb: 453.59237,
  lbs: 453.59237,
  pound: 453.59237,
  pounds: 453.59237,
}

/** Grams for one of `label` if it's a known mass unit, else null. */
export function massUnitToGrams(label: string): number | null {
  return MASS_UNIT_GRAMS[label.trim().toLowerCase()] ?? null
}

/** Per-gram nutrients for a serving, or null when its gram weight is unknown. */
export function perGram(
  nutrients: Nutrients,
  servingGrams: number | null,
): Nutrients | null {
  if (!servingGrams || servingGrams <= 0) return null
  return scaleNutrients(nutrients, 1 / servingGrams)
}

/**
 * Nutrients for one of a portion. Uses the portion's own facts when overridden,
 * otherwise auto-scales the base by grams. Null when neither is possible.
 */
export function computePortionNutrients(
  baseNutrients: Nutrients,
  baseGrams: number | null,
  portion: Pick<Portion, 'grams' | 'nutrients'>,
): Nutrients | null {
  if (portion.nutrients && Object.keys(portion.nutrients).length > 0)
    return portion.nutrients
  const pg = perGram(baseNutrients, baseGrams)
  if (!pg || portion.grams == null || portion.grams <= 0) return null
  return scaleNutrients(pg, portion.grams)
}

export interface ServingOption {
  id: string // 'base' or a portion id
  label: string
  qty: number // base serving qty for this option (portions are per 1)
  nutrients: Nutrients // per `qty label`
}

/** Selectable units for logging a food: its base serving + any usable portions. */
export function servingOptions(food: Food): ServingOption[] {
  const opts: ServingOption[] = [
    {
      id: 'base',
      label: food.serving_unit,
      qty: food.serving_qty,
      nutrients: food.nutrients,
    },
  ]
  for (const p of food.portions ?? []) {
    if (!p.label.trim()) continue
    const n = computePortionNutrients(food.nutrients, food.serving_grams, p)
    if (n) opts.push({ id: p.id, label: p.label, qty: 1, nutrients: n })
  }
  return opts
}

// A selectable measure for a recipe ingredient. `nutrients` are per ONE of
// `unit`; `grams` is the gram weight of one unit (null when unknown, e.g. a
// count-based portion). `unit` is what's stored on recipe_ingredients.unit.
export interface IngredientUnit {
  unit: string // 'base' | a portion id | a mass unit ('g' | 'oz' | 'lb')
  label: string
  nutrients: Nutrients
  grams: number | null
}

// Mass units offered for any ingredient whose serving gram-weight is known.
const INGREDIENT_MASS_UNITS = ['g', 'oz', 'lb'] as const

/**
 * Measures a recipe ingredient can be entered in: the food's base serving, any
 * of its portions, plus g/oz/lb when the base serving's gram weight is known.
 * Mirrors `servingOptions` but adds mass units (recipes let you weigh things).
 */
export function ingredientUnits(food: Food): IngredientUnit[] {
  const units: IngredientUnit[] = [
    {
      unit: 'base',
      label:
        food.serving_qty === 1
          ? food.serving_unit
          : `${food.serving_qty} ${food.serving_unit}`,
      nutrients: food.nutrients,
      grams: food.serving_grams,
    },
  ]
  for (const p of food.portions ?? []) {
    if (!p.label.trim()) continue
    const n = computePortionNutrients(food.nutrients, food.serving_grams, p)
    if (n) units.push({ unit: p.id, label: p.label, nutrients: n, grams: p.grams })
  }
  const pg = perGram(food.nutrients, food.serving_grams)
  if (pg) {
    const baseUnit = food.serving_unit.trim().toLowerCase()
    for (const u of INGREDIENT_MASS_UNITS) {
      // Skip only when the base serving IS one of this unit (e.g. "1 g");
      // a "100 g" base still needs a per-gram option to weigh against.
      if (u === baseUnit && food.serving_qty === 1) continue
      const grams = MASS_UNIT_GRAMS[u]
      units.push({ unit: u, label: u, nutrients: scaleNutrients(pg, grams), grams })
    }
  }
  return units
}

/**
 * Resolve a diary snapshot's serving (qty + unit label) back to a selectable
 * `ingredientUnits` id: 'base' when it matches the food's current base serving,
 * else the per-1 unit (portion / mass) whose label matches. Null when nothing
 * matches (food redefined since, or snapshot fields absent).
 */
export function matchServingUnit(
  food: Food,
  serving_qty: number | null,
  serving_unit: string | null,
): string | null {
  if (serving_qty == null || !serving_unit) return null
  if (serving_qty === food.serving_qty && serving_unit === food.serving_unit)
    return 'base'
  if (serving_qty !== 1) return null
  const u = ingredientUnits(food).find(
    (x) => x.unit !== 'base' && x.label === serving_unit,
  )
  return u ? u.unit : null
}

/** The chosen measure for an ingredient, falling back to the base serving. */
export function resolveIngredientUnit(food: Food, unit: string): IngredientUnit {
  const units = ingredientUnits(food)
  return units.find((u) => u.unit === unit) ?? units[0]
}

/**
 * How many recipe servings one `unit` of a recipe food is. The base serving is
 * one recipe serving; a portion / mass unit converts by grams, else calories.
 */
export function recipeServingsPerUnit(recipe: Food, unit: string): number {
  const u = resolveIngredientUnit(recipe, unit)
  if (u.unit === 'base') return 1
  if (u.grams && recipe.serving_grams) return u.grams / recipe.serving_grams
  const base = recipe.nutrients.kcal
  const per = u.nutrients.kcal
  return base && per ? per / base : 1
}

/** Nutrients for `amount` of `unit` of an ingredient food. */
export function ingredientNutrients(
  food: Food,
  amount: number,
  unit: string,
): Nutrients {
  return scaleNutrients(resolveIngredientUnit(food, unit).nutrients, amount)
}

/**
 * Base-serving multiplier equivalent to `amount unit`, stored on
 * recipe_ingredients.servings for backward-compat. Derived from gram weights
 * when known, else the raw amount.
 */
export function ingredientServings(
  food: Food,
  amount: number,
  unit: string,
): number {
  const u = resolveIngredientUnit(food, unit)
  if (u.grams != null && food.serving_grams && food.serving_grams > 0)
    return (amount * u.grams) / food.serving_grams
  return amount
}

// A recipe ingredient row — the fields the per-serving recompute reads
// (mirrors recipe_ingredients).
export interface RecipeIngredientInput {
  ingredient_food_id: string
  amount: number | null
  servings: number
  unit: string | null
}

/**
 * Per-serving nutrients for a recipe: sum each ingredient's contribution, then
 * divide by the recipe yield. An ingredient whose food isn't in `foodsById`
 * contributes nothing. Pure core of the recompute in useRecipes.
 */
export function recipePerServing(
  ingredients: RecipeIngredientInput[],
  foodsById: Map<string, Food>,
  yieldServings: number,
): Nutrients {
  const total = sumNutrients(
    ingredients.map((i) => {
      const f = foodsById.get(i.ingredient_food_id)
      if (!f) return {}
      return ingredientNutrients(f, i.amount ?? i.servings, i.unit ?? 'base')
    }),
  )
  return scaleNutrients(total, 1 / (yieldServings || 1))
}

/** How one logged diary entry becomes a recipe ingredient (see entryAsIngredient). */
export type EntryIngredient =
  | {
      kind: 'link'
      ingredient_food_id: string
      amount: number
      unit: string
      servings: number
    }
  | {
      kind: 'snapshot'
      amount: number
      unit: 'base'
      servings: number
      /** Gram weight of the snapshot's base serving when its unit is a mass unit. */
      serving_grams: number | null
    }

// Nutrients compared to decide whether a library food still gives what was logged.
const LINK_CHECK_KEYS: NutrientKey[] = ['kcal', 'protein', 'carb', 'fat']

/**
 * Turn a logged diary entry into a recipe ingredient at the amount eaten.
 * Links to the entry's library food when that food, at the logged unit, still
 * gives what was logged, so the recipe editor can re-weigh it in any unit.
 * Otherwise (a quick add, a food that is gone, or one redefined since) it is a
 * snapshot of the entry, which the caller saves as an archived food, so the
 * recipe always matches what the diary showed.
 */
export function entryAsIngredient(
  entry: {
    servings: number
    serving_qty: number | null
    serving_unit: string | null
    nutrients: Nutrients
  },
  food: Food | undefined,
): EntryIngredient {
  const amount = entry.servings
  if (food) {
    const unit = matchServingUnit(food, entry.serving_qty, entry.serving_unit)
    if (unit) {
      const now = ingredientNutrients(food, amount, unit)
      const same = LINK_CHECK_KEYS.every((k) => {
        const a = (entry.nutrients[k] ?? 0) * amount
        const b = now[k] ?? 0
        return Math.abs(a - b) <= Math.max(1, 0.03 * Math.max(a, b))
      })
      if (same)
        return {
          kind: 'link',
          ingredient_food_id: food.id,
          amount,
          unit,
          servings: ingredientServings(food, amount, unit),
        }
    }
  }
  const g = entry.serving_unit ? massUnitToGrams(entry.serving_unit) : null
  return {
    kind: 'snapshot',
    amount,
    unit: 'base',
    servings: amount,
    serving_grams: g != null && entry.serving_qty ? g * entry.serving_qty : null,
  }
}

/**
 * A recipe whose stored per-serving calories differ from its ingredient sum by
 * more than `tolerance` (e.g. a MyFitnessPal panel imported verbatim). Any
 * recipe edit recomputes from the ingredients and replaces the stored numbers,
 * so the editor asks first. Null when they agree or nothing is stored.
 */
export function storedPanelDrift(
  stored: Nutrients,
  computed: Nutrients,
  tolerance = 0.03,
): { stored: number; computed: number } | null {
  const s = stored.kcal ?? 0
  const c = computed.kcal ?? 0
  if (s <= 0) return null
  return Math.abs(c - s) / s > tolerance ? { stored: s, computed: c } : null
}
