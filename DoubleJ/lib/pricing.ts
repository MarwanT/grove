/**
 * True when blurred input represents a different price than the stored
 * value. Compares numerically so "5.00" vs 5 doesn't fire a redundant
 * save. Handles the four edges:
 *   raw=''  current=null  → no change
 *   raw=''  current=N     → cleared
 *   raw=N   current=null  → set (including raw='0', which is a real
 *                           value distinct from "no price")
 *   raw=N   current=M     → changed iff N !== M
 * Invalid input is dropped.
 */
export function priceChanged(raw: string, current: number | null): boolean {
  const trimmed = raw.trim()
  if (trimmed === '') return current != null
  const parsed = Number(trimmed)
  if (Number.isNaN(parsed)) return false
  return current === null || parsed !== current
}

export type IngredientPart = { ingredient_id: string; grams: number }

/**
 * Estimate the ingredient cost for a bread given its recipe + flour composition.
 * Returns 0 when both are absent (e.g. Babka, no composition tracked).
 */
export function estimateBreadCost(
  recipeId: string | null,
  flourId:  string | null,
  partsByRecipe: Map<string, IngredientPart[]>,
  partsByFlour:  Map<string, IngredientPart[]>,
  priceMap:      Map<string, number>,
): number {
  const merged = new Map<string, number>()
  if (recipeId) {
    for (const p of partsByRecipe.get(recipeId) ?? []) {
      merged.set(p.ingredient_id, (merged.get(p.ingredient_id) ?? 0) + p.grams)
    }
  }
  if (flourId) {
    for (const p of partsByFlour.get(flourId) ?? []) {
      merged.set(p.ingredient_id, (merged.get(p.ingredient_id) ?? 0) + p.grams)
    }
  }
  let cost = 0
  for (const [ingredientId, grams] of merged) {
    cost += grams * (priceMap.get(ingredientId) ?? 0)
  }
  return cost
}
