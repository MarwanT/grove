import { describe, it, expect } from 'vitest'
import { estimateBreadCost, priceChanged, type IngredientPart } from './pricing'

const parts = (init: [string, IngredientPart[]][]) => new Map<string, IngredientPart[]>(init)
const prices = (init: [string, number][]) => new Map<string, number>(init)

describe('estimateBreadCost', () => {
  it('is 0 when both recipe and flour are absent', () => {
    expect(estimateBreadCost(null, null, parts([]), parts([]), prices([]))).toBe(0)
  })

  it('costs recipe parts by $/g', () => {
    const cost = estimateBreadCost(
      'R', null,
      parts([['R', [{ ingredient_id: 'flour', grams: 500 }]]]),
      parts([]),
      prices([['flour', 0.5]]),
    )
    expect(cost).toBe(250)
  })

  it('merges recipe + flour grams for the same ingredient before pricing', () => {
    const cost = estimateBreadCost(
      'R', 'F',
      parts([['R', [{ ingredient_id: 'flour', grams: 500 }]]]),
      parts([['F', [{ ingredient_id: 'flour', grams: 100 }, { ingredient_id: 'water', grams: 200 }]]]),
      prices([['flour', 0.5], ['water', 0.25]]),
    )
    // flour (500+100)=600 * 0.5 = 300; water 200 * 0.25 = 50 → 350
    expect(cost).toBe(350)
  })

  it('treats an unpriced ingredient as 0', () => {
    const cost = estimateBreadCost(
      'R', null,
      parts([['R', [{ ingredient_id: 'flour', grams: 500 }, { ingredient_id: 'salt', grams: 10 }]]]),
      parts([]),
      prices([['flour', 0.5]]),   // salt has no price
    )
    expect(cost).toBe(250)
  })
})

describe('priceChanged', () => {
  it('no change when blank stays null', () => {
    expect(priceChanged('', null)).toBe(false)
  })
  it('cleared when blank against a value', () => {
    expect(priceChanged('', 5)).toBe(true)
  })
  it('treats 0 as a real value distinct from "no price"', () => {
    expect(priceChanged('0', null)).toBe(true)
  })
  it('ignores numerically-equal reformatting', () => {
    expect(priceChanged('5.00', 5)).toBe(false)
  })
  it('drops invalid input', () => {
    expect(priceChanged('abc', 5)).toBe(false)
  })
})
