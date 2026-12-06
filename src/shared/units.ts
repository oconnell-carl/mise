import type { BaseUnit, IngredientCatalogItem, Unit } from './types.js';

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function scaleQuantity(quantity: number, baseServings: number, targetServings: number): number {
  if (baseServings <= 0 || targetServings <= 0) return quantity;
  return (quantity * targetServings) / baseServings;
}

/**
 * Convert a recipe ingredient quantity+unit into the catalog item's base unit ('g' | 'ml' | 'pcs').
 */
export function toBaseQuantity(
  quantity: number,
  unit: Unit,
  item?: Pick<IngredientCatalogItem, 'baseUnit' | 'gramsPerPiece'>
): { amount: number; unit: BaseUnit } {
  const gramsPerPiece = item?.gramsPerPiece && item.gramsPerPiece > 0 ? item.gramsPerPiece : 100;
  const targetBase: BaseUnit = item?.baseUnit ?? inferBaseUnit(unit);

  // First convert to intermediate canonical mass/volume/count
  let grams: number | null = null;
  let ml: number | null = null;
  let pcs: number | null = null;

  switch (unit) {
    case 'g':
      grams = quantity;
      break;
    case 'kg':
      grams = quantity * 1000;
      break;
    case 'ml':
      ml = quantity;
      break;
    case 'l':
      ml = quantity * 1000;
      break;
    case 'tbsp':
      ml = quantity * 15;
      grams = quantity * 15;
      break;
    case 'tsp':
      ml = quantity * 5;
      grams = quantity * 5;
      break;
    case 'can':
      grams = quantity * 400;
      ml = quantity * 400;
      pcs = quantity;
      break;
    case 'clove':
      pcs = quantity;
      grams = quantity * 5;
      break;
    case 'slice':
      pcs = quantity;
      grams = quantity * (gramsPerPiece || 30);
      break;
    case 'bunch':
      pcs = quantity;
      grams = quantity * (gramsPerPiece || 60);
      break;
    case 'pcs':
      pcs = quantity;
      grams = quantity * gramsPerPiece;
      break;
  }

  if (targetBase === 'g') {
    if (grams !== null) return { amount: grams, unit: 'g' };
    if (ml !== null) return { amount: ml, unit: 'g' };
    return { amount: (pcs ?? quantity) * gramsPerPiece, unit: 'g' };
  }

  if (targetBase === 'ml') {
    if (ml !== null) return { amount: ml, unit: 'ml' };
    if (grams !== null) return { amount: grams, unit: 'ml' };
    return { amount: (pcs ?? quantity) * gramsPerPiece, unit: 'ml' };
  }

  // targetBase === 'pcs'
  if (pcs !== null) return { amount: pcs, unit: 'pcs' };
  if (grams !== null) return { amount: grams / gramsPerPiece, unit: 'pcs' };
  if (ml !== null) return { amount: ml / gramsPerPiece, unit: 'pcs' };
  return { amount: quantity, unit: 'pcs' };
}

export function inferBaseUnit(unit: Unit): BaseUnit {
  if (unit === 'ml' || unit === 'l' || unit === 'tbsp' || unit === 'tsp') return 'ml';
  if (unit === 'pcs' || unit === 'clove' || unit === 'slice' || unit === 'bunch') return 'pcs';
  return 'g';
}

/**
 * Convert a quantity in baseUnit to grams/ml equivalent for nutrition-per-100 calculation.
 */
export function toGramsEquivalent(
  baseAmount: number,
  baseUnit: BaseUnit,
  gramsPerPiece = 100
): number {
  if (baseUnit === 'pcs') {
    return baseAmount * (gramsPerPiece > 0 ? gramsPerPiece : 100);
  }
  return baseAmount;
}

export function formatQuantity(quantity: number, unit: Unit | BaseUnit): string {
  if (unit === 'g' && quantity >= 1000) {
    return `${trimTrailingZeros(round2(quantity / 1000))} kg`;
  }
  if (unit === 'ml' && quantity >= 1000) {
    return `${trimTrailingZeros(round2(quantity / 1000))} L`;
  }
  const rounded = quantity < 10 ? round1(quantity) : Math.round(quantity);
  return `${trimTrailingZeros(rounded)} ${unit}`;
}

export function formatEur(amount: number): string {
  return `€${round2(amount).toFixed(2)}`;
}

function trimTrailingZeros(n: number): string {
  return Number.isInteger(n) ? String(n) : String(parseFloat(n.toFixed(2)));
}
