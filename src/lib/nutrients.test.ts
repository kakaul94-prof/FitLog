import { describe, expect, it } from 'vitest'
import {
  computePortionNutrients,
  formatNutrient,
  massUnitToGrams,
  perGram,
  roundNutrients,
  scaleNutrients,
  servingOptions,
  sumNutrients,
  ingredientUnits,
  ingredientNutrients,
  ingredientServings,
  matchServingUnit,
  recipePerServing,
  storedPanelDrift,
  recipeServingsPerUnit,
  entryAsIngredient,
} from './nutrients'
import type { Food, Nutrients } from './database.types'

describe('scaleNutrients', () => {
  it('multiplies every amount by the factor', () => {
    expect(scaleNutrients({ kcal: 100, protein: 10 }, 2)).toEqual({
      kcal: 200,
      protein: 20,
    })
  })
  it('scales to zero', () => {
    expect(scaleNutrients({ kcal: 100 }, 0)).toEqual({ kcal: 0 })
  })
})

describe('roundNutrients', () => {
  it('rounds each amount to a whole number', () => {
    expect(roundNutrients({ kcal: 100.6, protein: 9.4, fat: 0.5 })).toEqual({
      kcal: 101,
      protein: 9,
      fat: 1,
    })
  })
})

describe('sumNutrients', () => {
  it('adds matching keys across sets', () => {
    expect(
      sumNutrients([
        { kcal: 100, protein: 10 },
        { kcal: 50, fat: 5 },
      ]),
    ).toEqual({ kcal: 150, protein: 10, fat: 5 })
  })
  it('returns an empty object for no sets', () => {
    expect(sumNutrients([])).toEqual({})
  })
})

describe('formatNutrient', () => {
  it('rounds to a whole number', () => {
    expect(formatNutrient(2.6)).toBe('3')
    expect(formatNutrient(0.4)).toBe('0') // a trace still reads as 0, not "—"
  })
  it('coerces non-finite values to "0"', () => {
    expect(formatNutrient(NaN)).toBe('0')
    expect(formatNutrient(Infinity)).toBe('0')
  })
})

describe('massUnitToGrams', () => {
  it('maps known mass units', () => {
    expect(massUnitToGrams('g')).toBe(1)
    expect(massUnitToGrams('kg')).toBe(1000)
    expect(massUnitToGrams('oz')).toBeCloseTo(28.3495, 4)
  })
  it('is case- and whitespace-insensitive', () => {
    expect(massUnitToGrams('  KG ')).toBe(1000)
  })
  it('returns null for non-mass units', () => {
    expect(massUnitToGrams('cup')).toBeNull()
  })
})

describe('perGram', () => {
  it('divides nutrients by the serving grams', () => {
    expect(perGram({ kcal: 100, protein: 8 }, 50)).toEqual({
      kcal: 2,
      protein: 0.16,
    })
  })
  it('returns null when grams are unknown or non-positive', () => {
    expect(perGram({ kcal: 100 }, null)).toBeNull()
    expect(perGram({ kcal: 100 }, 0)).toBeNull()
    expect(perGram({ kcal: 100 }, -5)).toBeNull()
  })
})

describe('computePortionNutrients', () => {
  it('prefers the portion’s own facts when present', () => {
    const out = computePortionNutrients({ kcal: 100 }, 100, {
      grams: 30,
      nutrients: { kcal: 42 },
    })
    expect(out).toEqual({ kcal: 42 })
  })
  it('auto-scales from the base by grams when no override', () => {
    // base 200 kcal per 100 g -> a 30 g portion is 60 kcal
    expect(
      computePortionNutrients({ kcal: 200 }, 100, { grams: 30 }),
    ).toEqual({ kcal: 60 })
  })
  it('returns null when neither facts nor a usable gram weight exist', () => {
    expect(computePortionNutrients({ kcal: 200 }, null, { grams: 30 })).toBeNull()
    expect(computePortionNutrients({ kcal: 200 }, 100, { grams: null })).toBeNull()
  })
})

describe('servingOptions', () => {
  const food: Food = {
    id: 'f1',
    user_id: 'u1',
    name: 'Oats',
    brand: null,
    source: 'manual',
    source_id: null,
    serving_qty: 1,
    serving_unit: 'cup',
    serving_grams: 100,
    recipe_servings: null,
    nutrients: { kcal: 200 },
    portions: [
      { id: 'p1', label: 'half cup', grams: 50 },
      { id: 'p2', label: '   ', grams: 25 }, // blank label -> skipped
    ],
    archived: false,
    created_at: '',
    updated_at: '',
  }

  it('always includes the base serving first', () => {
    const opts = servingOptions(food)
    expect(opts[0]).toMatchObject({
      id: 'base',
      label: 'cup',
      qty: 1,
      nutrients: { kcal: 200 },
    })
  })
  it('adds usable portions and scales their nutrients', () => {
    const opts = servingOptions(food)
    const half = opts.find((o) => o.id === 'p1')
    expect(half).toMatchObject({ label: 'half cup', qty: 1, nutrients: { kcal: 100 } })
  })
  it('skips blank-label portions', () => {
    expect(servingOptions(food).some((o) => o.id === 'p2')).toBe(false)
  })
})

describe('ingredientUnits', () => {
  // Oats: base = 1 cup = 100 g, 200 kcal; plus a half-cup portion.
  const food: Food = {
    id: 'f1',
    user_id: 'u1',
    name: 'Oats',
    brand: null,
    source: 'manual',
    source_id: null,
    serving_qty: 1,
    serving_unit: 'cup',
    serving_grams: 100,
    recipe_servings: null,
    nutrients: { kcal: 200, protein: 10 },
    portions: [{ id: 'p1', label: 'half cup', grams: 50 }],
    archived: false,
    created_at: '',
    updated_at: '',
  }
  // No gram weight known -> mass units can't be offered.
  const noGrams: Food = { ...food, serving_grams: null, portions: [] }

  it('offers base, portions, and mass units when grams are known', () => {
    const units = ingredientUnits(food).map((u) => u.unit)
    expect(units).toEqual(['base', 'p1', 'g', 'oz', 'lb'])
  })
  it('falls back to base only when the gram weight is unknown', () => {
    expect(ingredientUnits(noGrams).map((u) => u.unit)).toEqual(['base'])
  })
  it('scales nutrients per gram for mass units', () => {
    const g = ingredientUnits(food).find((u) => u.unit === 'g')
    expect(g?.nutrients).toEqual({ kcal: 2, protein: 0.1 }) // 200 kcal / 100 g
  })
  it('still offers per-gram for a multi-gram base serving (e.g. USDA 100 g)', () => {
    const usda: Food = {
      ...food,
      serving_qty: 100,
      serving_unit: 'g',
      portions: [],
    }
    const g = ingredientUnits(usda).find((u) => u.unit === 'g')
    expect(g?.nutrients).toEqual({ kcal: 2, protein: 0.1 })
  })
  it('does not double-list the base when it already is one of a mass unit', () => {
    const perG: Food = {
      ...food,
      serving_qty: 1,
      serving_unit: 'g',
      serving_grams: 1,
      portions: [],
    }
    expect(ingredientUnits(perG).map((u) => u.unit)).toEqual(['base', 'oz', 'lb'])
  })
})

describe('matchServingUnit', () => {
  // Oats: base = 1 cup = 100 g, plus a half-cup portion.
  const food: Food = {
    id: 'f1',
    user_id: 'u1',
    name: 'Oats',
    brand: null,
    source: 'manual',
    source_id: null,
    serving_qty: 1,
    serving_unit: 'cup',
    serving_grams: 100,
    recipe_servings: null,
    nutrients: { kcal: 200 },
    portions: [{ id: 'p1', label: 'half cup', grams: 50 }],
    archived: false,
    created_at: '',
    updated_at: '',
  }

  it('matches the base serving by qty + unit', () => {
    expect(matchServingUnit(food, 1, 'cup')).toBe('base')
  })
  it('matches a portion by its label (snapshots are per 1)', () => {
    expect(matchServingUnit(food, 1, 'half cup')).toBe('p1')
  })
  it('matches a mass unit', () => {
    expect(matchServingUnit(food, 1, 'g')).toBe('g')
  })
  it('returns null when the food was redefined or fields are absent', () => {
    expect(matchServingUnit(food, 2, 'cup')).toBeNull() // base qty changed
    expect(matchServingUnit(food, 1, 'scoop')).toBeNull() // unknown label
    expect(matchServingUnit(food, null, 'cup')).toBeNull()
    expect(matchServingUnit(food, 1, null)).toBeNull()
  })
  it('cannot match mass units when the gram weight is unknown', () => {
    expect(matchServingUnit({ ...food, serving_grams: null }, 1, 'g')).toBeNull()
  })
})

describe('ingredientNutrients', () => {
  const food: Food = {
    id: 'f1',
    user_id: 'u1',
    name: 'Oats',
    brand: null,
    source: 'manual',
    source_id: null,
    serving_qty: 1,
    serving_unit: 'cup',
    serving_grams: 100,
    recipe_servings: null,
    nutrients: { kcal: 200 },
    portions: [],
    archived: false,
    created_at: '',
    updated_at: '',
  }
  it('scales the base serving by amount', () => {
    expect(ingredientNutrients(food, 2, 'base')).toEqual({ kcal: 400 })
  })
  it('weighs out a mass amount', () => {
    expect(ingredientNutrients(food, 50, 'g')).toEqual({ kcal: 100 })
  })
  it('falls back to base for an unknown unit', () => {
    expect(ingredientNutrients(food, 1, 'bogus')).toEqual({ kcal: 200 })
  })
})

describe('ingredientServings', () => {
  const food: Food = {
    id: 'f1',
    user_id: 'u1',
    name: 'Oats',
    brand: null,
    source: 'manual',
    source_id: null,
    serving_qty: 1,
    serving_unit: 'cup',
    serving_grams: 100,
    recipe_servings: null,
    nutrients: { kcal: 200 },
    portions: [],
    archived: false,
    created_at: '',
    updated_at: '',
  }
  it('returns the amount for base servings', () => {
    expect(ingredientServings(food, 2, 'base')).toBe(2)
  })
  it('converts a mass amount to a base-serving multiplier', () => {
    expect(ingredientServings(food, 50, 'g')).toBe(0.5) // 50 g / 100 g per cup
  })
})

describe('recipePerServing', () => {
  function mkFood(id: string, nutrients: Nutrients, extra: Partial<Food> = {}): Food {
    return {
      id,
      user_id: 'u1',
      name: id,
      brand: null,
      source: 'manual',
      source_id: null,
      serving_qty: 1,
      serving_unit: 'serving',
      serving_grams: null,
      recipe_servings: null,
      nutrients,
      portions: [],
      archived: false,
      created_at: '',
      updated_at: '',
      ...extra,
    }
  }
  const ri = (
    ingredient_food_id: string,
    amount: number | null,
    unit = 'base',
    servings = 1,
  ) => ({ ingredient_food_id, amount, unit, servings })

  it('sums base-serving ingredients and divides by the yield', () => {
    const byId = new Map<string, Food>([
      ['a', mkFood('a', { kcal: 100, protein: 10 })],
      ['b', mkFood('b', { kcal: 50 })],
    ])
    // (100*2 + 50*1) / 2 servings
    expect(recipePerServing([ri('a', 2), ri('b', 1)], byId, 2)).toEqual({
      kcal: 125,
      protein: 10,
    })
  })

  it('skips ingredients whose food is missing', () => {
    const byId = new Map<string, Food>([['a', mkFood('a', { kcal: 100 })]])
    expect(recipePerServing([ri('a', 1), ri('ghost', 5)], byId, 1)).toEqual({
      kcal: 100,
    })
  })

  it('falls back to the stored servings when amount is null', () => {
    const byId = new Map<string, Food>([['a', mkFood('a', { kcal: 100 })]])
    expect(recipePerServing([ri('a', null, 'base', 3)], byId, 1)).toEqual({
      kcal: 300,
    })
  })

  it('weighs out mass-unit ingredients', () => {
    const byId = new Map<string, Food>([
      ['a', mkFood('a', { kcal: 200 }, { serving_grams: 100 })],
    ])
    // 50 g of a 100 g / 200 kcal food
    expect(recipePerServing([ri('a', 50, 'g')], byId, 1)).toEqual({ kcal: 100 })
  })

  it('treats a zero yield as a single serving', () => {
    const byId = new Map<string, Food>([['a', mkFood('a', { kcal: 100 })]])
    expect(recipePerServing([ri('a', 1)], byId, 0)).toEqual({ kcal: 100 })
  })
})

describe('storedPanelDrift', () => {
  it('is null when the stored panel matches the ingredient sum', () => {
    expect(storedPanelDrift({ kcal: 214 }, { kcal: 213 })).toBeNull()
  })

  it('flags a stored panel that differs by more than 3%', () => {
    expect(storedPanelDrift({ kcal: 420 }, { kcal: 455 })).toEqual({
      stored: 420,
      computed: 455,
    })
  })

  it('flags a stored panel with no ingredients behind it', () => {
    expect(storedPanelDrift({ kcal: 300 }, {})).toEqual({ stored: 300, computed: 0 })
  })

  it('is null when nothing is stored yet (a new recipe)', () => {
    expect(storedPanelDrift({}, { kcal: 500 })).toBeNull()
  })
})

describe('recipeServingsPerUnit', () => {
  const recipe: Food = {
    id: 'r1',
    user_id: 'u1',
    name: 'Mac',
    brand: null,
    source: 'recipe',
    source_id: null,
    serving_qty: 1,
    serving_unit: 'serving',
    serving_grams: 200,
    recipe_servings: 8,
    nutrients: { kcal: 400 },
    portions: [{ id: 'p1', label: 'bowl', grams: 300 }],
    archived: false,
    created_at: '',
    updated_at: '',
  }

  it('counts the base serving as one recipe serving', () => {
    expect(recipeServingsPerUnit(recipe, 'base')).toBe(1)
  })

  it('converts portions and mass units by grams', () => {
    expect(recipeServingsPerUnit(recipe, 'p1')).toBe(1.5)
    expect(recipeServingsPerUnit(recipe, 'g')).toBe(1 / 200)
  })

  it('falls back to the base serving for an unknown unit', () => {
    expect(recipeServingsPerUnit(recipe, 'gone')).toBe(1)
  })
})

describe('entryAsIngredient', () => {
  // Oats: base = 1 cup = 100 g, plus a half-cup portion.
  const oats: Food = {
    id: 'oats',
    user_id: 'u1',
    name: 'Oats',
    brand: null,
    source: 'manual',
    source_id: null,
    serving_qty: 1,
    serving_unit: 'cup',
    serving_grams: 100,
    recipe_servings: null,
    nutrients: { kcal: 380, protein: 13, carb: 68, fat: 7 },
    portions: [{ id: 'p1', label: 'half cup', grams: 50 }],
    archived: false,
    created_at: '',
    updated_at: '',
  }

  it('links a base-serving entry at the servings eaten', () => {
    const r = entryAsIngredient(
      { servings: 1.5, serving_qty: 1, serving_unit: 'cup', nutrients: oats.nutrients },
      oats,
    )
    expect(r).toEqual({
      kind: 'link',
      ingredient_food_id: 'oats',
      amount: 1.5,
      unit: 'base',
      servings: 1.5,
    })
  })

  it('links a gram-weighed entry in grams', () => {
    // Logged 80 g: the snapshot is per 1 g.
    const perG = scaleNutrients(oats.nutrients, 1 / 100)
    const r = entryAsIngredient(
      { servings: 80, serving_qty: 1, serving_unit: 'g', nutrients: perG },
      oats,
    )
    expect(r.kind).toBe('link')
    if (r.kind !== 'link') return
    expect(r.unit).toBe('g')
    expect(r.amount).toBe(80)
    expect(r.servings).toBeCloseTo(0.8)
  })

  it('links a portion entry by its portion id', () => {
    const half = scaleNutrients(oats.nutrients, 0.5)
    const r = entryAsIngredient(
      { servings: 2, serving_qty: 1, serving_unit: 'half cup', nutrients: half },
      oats,
    )
    expect(r).toMatchObject({ kind: 'link', unit: 'p1', amount: 2, servings: 1 })
  })

  it('snapshots when the food was redefined since it was logged', () => {
    const r = entryAsIngredient(
      { servings: 1, serving_qty: 1, serving_unit: 'cup', nutrients: { kcal: 300, protein: 13, carb: 68, fat: 7 } },
      oats,
    )
    expect(r.kind).toBe('snapshot')
  })

  it('snapshots when only a macro changed', () => {
    const r = entryAsIngredient(
      { servings: 1, serving_qty: 1, serving_unit: 'cup', nutrients: { ...oats.nutrients, protein: 20 } },
      oats,
    )
    expect(r.kind).toBe('snapshot')
  })

  it('tolerates rounding noise', () => {
    const r = entryAsIngredient(
      { servings: 1, serving_qty: 1, serving_unit: 'cup', nutrients: { kcal: 380.4, protein: 13.2, carb: 68, fat: 7 } },
      oats,
    )
    expect(r.kind).toBe('link')
  })

  it('snapshots a quick add (no food) at its servings', () => {
    const r = entryAsIngredient(
      { servings: 1, serving_qty: null, serving_unit: null, nutrients: { kcal: 250 } },
      undefined,
    )
    expect(r).toEqual({ kind: 'snapshot', amount: 1, unit: 'base', servings: 1, serving_grams: null })
  })

  it('keeps the gram weight of a mass-unit snapshot', () => {
    const r = entryAsIngredient(
      { servings: 2, serving_qty: 30, serving_unit: 'g', nutrients: { kcal: 120 } },
      undefined,
    )
    expect(r).toMatchObject({ kind: 'snapshot', amount: 2, serving_grams: 30 })
  })

  it('snapshots when the logged unit no longer exists on the food', () => {
    const r = entryAsIngredient(
      { servings: 1, serving_qty: 1, serving_unit: 'scoop', nutrients: { kcal: 120 } },
      oats,
    )
    expect(r.kind).toBe('snapshot')
  })
})
