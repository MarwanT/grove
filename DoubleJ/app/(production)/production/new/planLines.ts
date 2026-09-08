/** A plan-bake product line as the form edits it (qty is a raw input string). */
export type PlanLine = { tempId: string; productId: string; productName: string; qty: string }

/** One open order behind a product's demand (for the "what's needed" panel). */
export type PlanDemandOrder = {
  orderId: string; orderNumber: number; customerName: string; neededBy: string | null; open: number
}

/** A produced product with open demand + the orders behind it, for tap-to-add. */
export type PlanDemandProduct = {
  productId: string; name: string
  toBake: number; onHand: number; reserved: number; free: number
  orders: PlanDemandOrder[]
}

/**
 * Add `qty` of a product to the plan lines: bump the existing line for that product
 * if one is present, else append a fresh line — first dropping a single pristine
 * blank row so the first tap-to-add doesn't leave an empty line behind. `makeId` is
 * injected so this stays pure and testable.
 */
export function addProductToPlanLines(
  lines: PlanLine[],
  add: { productId: string; productName: string; qty: number },
  makeId: () => string,
): PlanLine[] {
  const existing = lines.find(l => l.productId === add.productId)
  if (existing) {
    return lines.map(l =>
      l.tempId === existing.tempId
        ? { ...l, qty: String((Number(l.qty) || 0) + add.qty) }
        : l)
  }
  const pruned = lines.filter(l => l.productId !== '' || l.qty.trim() !== '')
  return [...pruned, { tempId: makeId(), productId: add.productId, productName: add.productName, qty: String(add.qty) }]
}
