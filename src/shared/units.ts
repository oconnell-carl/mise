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

export function toBaseQuantity(
  quantity: number,
  unit: Unit,
  item?: Pick<IngredientCatalogItem, 'baseUnit' | 'gramsPerPiece'>
): { amount: number; unit: BaseUnit } {
  const gramsPerPiece = item?.gramsPerPiece && item.gramsPerPiece > 0 ? item.gramsPerPiece : 100;
  const targetBase: BaseUnit = item?.baseUnit ?? inferBaseUnit(unit);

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

const CUP_FRACTIONS: ReadonlyArray<readonly [number, string]> = [
  [0.25, '1/4'],
  [1 / 3, '1/3'],
  [0.5, '1/2'],
  [2 / 3, '2/3'],
  [0.75, '3/4'],
];

function formatUsCups(ml: number): string {
  const cups = ml / 240;
  if (cups <= 4) {
    const whole = Math.floor(cups);
    const frac = cups - whole;
    if (frac <= 0.045 && whole >= 1) {
      return `${whole} ${whole === 1 ? 'cup' : 'cups'}`;
    }
    if (frac >= 0.955) {
      const next = whole + 1;
      return `${next} ${next === 1 ? 'cup' : 'cups'}`;
    }
    for (const [val, label] of CUP_FRACTIONS) {
      if (Math.abs(frac - val) <= 0.035) {
        return whole > 0 ? `${whole} ${label} cups` : `${label} cup`;
      }
    }
  }
  const rounded = round1(cups);
  return `${trimTrailingZeros(rounded)} ${rounded === 1 ? 'cup' : 'cups'}`;
}

export function formatUnitConversion(quantity: number, unit: Unit | BaseUnit): string | null {
  if (!Number.isFinite(quantity) || quantity <= 0) return null;

  if (unit === 'g' || unit === 'kg') {
    const grams = unit === 'kg' ? quantity * 1000 : quantity;
    if (grams >= 450) {
      const lb = round1(grams / 453.59237);
      return lb > 0 ? `${trimTrailingZeros(lb)} lb` : null;
    }
    const oz = round1(grams / 28.349523125);
    return oz > 0 ? `${trimTrailingZeros(oz)} oz` : null;
  }

  if (unit === 'ml' || unit === 'l') {
    const ml = unit === 'l' ? quantity * 1000 : quantity;
    if (ml >= 60) {
      return formatUsCups(ml);
    }
    if (ml >= 15) {
      const tbsp = round1(ml / 15);
      return tbsp > 0 ? `${trimTrailingZeros(tbsp)} tbsp` : null;
    }
    if (ml >= 2.5) {
      const tsp = round1(ml / 5);
      return tsp > 0 ? `${trimTrailingZeros(tsp)} tsp` : null;
    }
    return null;
  }

  if (unit === 'tbsp') {
    const ml = round1(quantity * 15);
    return ml > 0 ? `${trimTrailingZeros(ml)} ml` : null;
  }

  if (unit === 'tsp') {
    const ml = round1(quantity * 5);
    return ml > 0 ? `${trimTrailingZeros(ml)} ml` : null;
  }

  if (unit === 'can') {
    const oz = round1((quantity * 400) / 28.349523125);
    return oz > 0 ? `${trimTrailingZeros(oz)} oz` : null;
  }

  return null;
}

export function formatEur(amount: number): string {
  return `€${round2(amount).toFixed(2)}`;
}

function trimTrailingZeros(n: number): string {
  return Number.isInteger(n) ? String(n) : String(parseFloat(n.toFixed(2)));
}
