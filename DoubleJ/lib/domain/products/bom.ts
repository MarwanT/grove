/**
 * Bill-of-materials graph helpers. An assembled product's BOM can reference other
 * products as sub-components; the DB blocks only DIRECT self-reference (bom_no_self),
 * so an indirect cycle (A → B → A) is otherwise creatable. The cost engine's `seen`
 * set keeps such a cycle from hanging, but the cyclic branch silently costs 0 —
 * a wrong (under)cost. We reject cycles at write time instead.
 */

/** Can we reach `target` from `start` following the product→component edges? */
function canReach(edges: Map<string, string[]>, start: string, target: string): boolean {
  const seen = new Set<string>()
  const stack = [...(edges.get(start) ?? [])]
  while (stack.length > 0) {
    const node = stack.pop() as string
    if (node === target) return true
    if (seen.has(node)) continue
    seen.add(node)
    for (const child of edges.get(node) ?? []) stack.push(child)
  }
  return false
}

/**
 * Would giving `root` the product-component children `childProductIds` introduce
 * a cycle, given every OTHER product's existing component edges? True iff, after
 * overlaying root's new children, `root` can reach itself.
 *
 * @param edges  productId → its product-component ids (root's entry, if any, is overwritten)
 */
export function bomWouldCycle(
  edges: Map<string, string[]>,
  root: string,
  childProductIds: string[],
): boolean {
  const overlay = new Map(edges)
  overlay.set(root, childProductIds)
  return canReach(overlay, root, root)
}
