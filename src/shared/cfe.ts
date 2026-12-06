import type { Recipe, RecipeIngredient, RecipeStep } from './types.js';
import { formatQuantity, scaleQuantity } from './units.js';

export interface CfeStageColumn {
  stageIndex: number;
  label: string;
}

export interface CfeCell {
  kind: 'step' | 'pass' | 'empty';
  stepId?: string;
  instruction?: string;
  durationMin?: number;
  rowSpan: number;
  colSpan: number;
  isMerge: boolean;
  /** If a step spans non-contiguous rows, this links the visual parts. */
  mergeGroupLabel?: string;
}

export interface CfeRow {
  ingredient: RecipeIngredient;
  scaledQtyDisplay: string;
  /** Map from column index (0..stages.length-1) to cell; omitted if covered by an earlier rowspan. */
  cells: Record<number, CfeCell>;
}

export interface CfeTable {
  stages: CfeStageColumn[];
  rows: CfeRow[];
  /** Steps that did not reference any ingredient (rendered in a footer row so nothing is ever lost). */
  unlinkedSteps: RecipeStep[];
}

/**
 * Pure single-source-of-truth projection from a Recipe into Cooking for Engineers
 * Tabular Recipe Notation (TRN).
 *
 * Invariants:
 * 1. Every recipe ingredient appears as exactly one row (ordered by first stage of use).
 * 2. Every recipe step appears in the table (either merged across its ingredient rows,
 *    or in unlinkedSteps if it references no ingredients).
 */
export function buildCfeTable(recipe: Recipe, targetServings?: number): CfeTable {
  const safeServings = targetServings && targetServings > 0 ? targetServings : recipe.servings;
  const sortedSteps = [...recipe.steps].sort((a, b) => a.stageIndex - b.stageIndex);

  // Collect distinct ordered stages
  const stageMap = new Map<number, string>();
  for (const step of sortedSteps) {
    if (!stageMap.has(step.stageIndex)) {
      stageMap.set(step.stageIndex, step.stageLabel || `Step ${step.stageIndex + 1}`);
    }
  }
  const stages: CfeStageColumn[] = Array.from(stageMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([stageIndex, label]) => ({ stageIndex, label }));

  const stageColIndex = new Map<number, number>(stages.map((s, idx) => [s.stageIndex, idx]));
  const ingById = new Map(recipe.ingredients.map((i) => [i.id, i]));

  // Order ingredients chronologically by earliest step usage, grouping ingredients
  // that first merge together so rowspans stay contiguous wherever possible.
  const firstUseOrder = new Map<string, { stage: number; stepOrd: number; origIdx: number }>();
  recipe.ingredients.forEach((ing, idx) => {
    firstUseOrder.set(ing.id, { stage: Number.MAX_SAFE_INTEGER, stepOrd: Number.MAX_SAFE_INTEGER, origIdx: idx });
  });
  sortedSteps.forEach((step, stepOrd) => {
    for (const ingId of step.ingredientIds) {
      const prev = firstUseOrder.get(ingId);
      if (prev && (step.stageIndex < prev.stage || (step.stageIndex === prev.stage && stepOrd < prev.stepOrd))) {
        firstUseOrder.set(ingId, { stage: step.stageIndex, stepOrd, origIdx: prev.origIdx });
      }
    }
  });

  const orderedIngredients = [...recipe.ingredients].sort((a, b) => {
    const oa = firstUseOrder.get(a.id)!;
    const ob = firstUseOrder.get(b.id)!;
    if (oa.stage !== ob.stage) return oa.stage - ob.stage;
    if (oa.stepOrd !== ob.stepOrd) return oa.stepOrd - ob.stepOrd;
    return oa.origIdx - ob.origIdx;
  });

  const rowIndexByIngId = new Map<string, number>(orderedIngredients.map((ing, idx) => [ing.id, idx]));

  // Build rows scaffold
  const rows: CfeRow[] = orderedIngredients.map((ing) => ({
    ingredient: ing,
    scaledQtyDisplay: formatQuantity(scaleQuantity(ing.quantity, recipe.servings, safeServings), ing.unit),
    cells: {},
  }));

  // Track which (row, col) positions are occupied
  const occupied = new Set<string>();
  const keyOf = (r: number, c: number) => `${r}:${c}`;

  const unlinkedSteps: RecipeStep[] = [];

  for (const step of sortedSteps) {
    const col = stageColIndex.get(step.stageIndex);
    if (col === undefined) continue;

    const validRowIndices = Array.from(
      new Set(
        step.ingredientIds
          .filter((id) => ingById.has(id))
          .map((id) => rowIndexByIngId.get(id)!)
      )
    ).sort((a, b) => a - b);

    if (validRowIndices.length === 0) {
      unlinkedSteps.push(step);
      continue;
    }

    // Group into contiguous row runs so HTML rowspan is always valid
    const runs: number[][] = [];
    for (const r of validRowIndices) {
      const lastRun = runs[runs.length - 1];
      if (lastRun && lastRun[lastRun.length - 1]! + 1 === r && !occupied.has(keyOf(r, col))) {
        lastRun.push(r);
      } else if (!occupied.has(keyOf(r, col))) {
        runs.push([r]);
      }
    }

    const isSplit = runs.length > 1;
    const isMerge = validRowIndices.length > 1;

    if (runs.length === 0) {
      // Every referenced ingredient row in this stage column is already occupied by an earlier step;
      // preserve the step in unlinkedSteps so the CFE view never silently drops a step.
      unlinkedSteps.push(step);
      continue;
    }

    for (const run of runs) {
      const startRow = run[0]!;
      const span = run.length;
      for (const r of run) {
        occupied.add(keyOf(r, col));
      }
      rows[startRow]!.cells[col] = {
        kind: 'step',
        stepId: step.id,
        instruction: step.instruction,
        durationMin: step.durationMin,
        rowSpan: span,
        colSpan: 1,
        isMerge,
        mergeGroupLabel: isSplit ? `Linked step (${step.stageLabel})` : undefined,
      };
    }
  }

  // Fill unoccupied cells with 'pass' (→ if ingredient already active) or 'empty' (—)
  for (let r = 0; r < rows.length; r++) {
    let seenFirstStep = false;
    for (let c = 0; c < stages.length; c++) {
      if (occupied.has(keyOf(r, c))) {
        seenFirstStep = true;
      } else {
        rows[r]!.cells[c] = {
          kind: seenFirstStep ? 'pass' : 'empty',
          rowSpan: 1,
          colSpan: 1,
          isMerge: false,
        };
      }
    }
  }

  return { stages, rows, unlinkedSteps };
}

/**
 * Auto-derive Cooking for Engineers structured steps from plain text instructions
 * (used when importing a recipe from a URL or entering standard steps).
 */
export function deriveCfeStepsFromText(
  ingredients: RecipeIngredient[],
  rawInstructions: string[]
): RecipeStep[] {
  const cleaned = rawInstructions.map((s) => s.trim()).filter(Boolean);
  if (cleaned.length === 0) {
    return [
      {
        id: 'step-1',
        stageIndex: 0,
        stageLabel: 'Prepare & Serve',
        instruction: 'Combine all ingredients and cook until done.',
        ingredientIds: ingredients.map((i) => i.id),
      },
    ];
  }

  const matchedIds = new Set<string>();
  const steps: RecipeStep[] = cleaned.map((text, idx) => {
    const lower = text.toLowerCase();
    const hits: string[] = [];

    for (const ing of ingredients) {
      // Match full name or significant words (>=4 chars) from ingredient name
      const words = ing.name
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4);
      const matched =
        lower.includes(ing.name.toLowerCase()) || words.some((w) => lower.includes(w));
      if (matched) {
        hits.push(ing.id);
        matchedIds.add(ing.id);
      }
    }

    const stageLabel = inferStageLabel(text, idx, cleaned.length);
    return {
      id: `step-${idx + 1}`,
      stageIndex: idx,
      stageLabel,
      instruction: text,
      ingredientIds: hits,
    };
  });

  // Final step acts as the merge/combine step for any unmatched ingredients (and if final step had none, all ingredients)
  const lastStep = steps[steps.length - 1]!;
  const unmatched = ingredients.filter((i) => !matchedIds.has(i.id)).map((i) => i.id);
  if (unmatched.length > 0) {
    lastStep.ingredientIds = Array.from(new Set([...lastStep.ingredientIds, ...unmatched]));
  }
  if (lastStep.ingredientIds.length === 0 && ingredients.length > 0) {
    lastStep.ingredientIds = ingredients.map((i) => i.id);
  }

  return steps;
}

function inferStageLabel(text: string, idx: number, total: number): string {
  const lower = text.toLowerCase();
  if (idx === 0 && /(preheat|chop|dice|slice|mince|peel|wash|rinse|prep)/.test(lower)) return 'Prep';
  if (/(boil|simmer|cook pasta|cook rice)/.test(lower)) return 'Boil / Simmer';
  if (/(sear|fry|saut[eé]|brown|heat oil|stir-fry)/.test(lower)) return 'Sear / Sauté';
  if (/(bake|roast|oven|air fry|grill)/.test(lower)) return 'Bake / Roast';
  if (/(sauce|stir in|whisk|mix|combine|fold|toss)/.test(lower)) return 'Combine';
  if (idx === total - 1) return 'Finish & Serve';
  return `Step ${idx + 1}`;
}
