import type { Recipe, RecipeIngredient, RecipeStep } from './types.js';
import { formatQuantity, scaleQuantity } from './units.js';

export interface CfeStageColumn {
  stageIndex: number;
  label: string;
}

export interface CfeCell {
  kind: 'step' | 'blank';
  stepId?: string;
  stageLabel?: string;
  instruction?: string;
  durationMin?: number;
  rowSpan: number;
  colSpan: number;
  isMerge: boolean;
  /** If a step still spans non-contiguous rows after dendrogram ordering, links the parts. */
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
  /**
   * Steps that did not reference any ingredient (rendered as RecipeTables-style top `prep` rows)
   * or collided in the same stage column (rendered as notes below so nothing is ever lost).
   */
  unlinkedSteps: RecipeStep[];
}

interface MergeNode {
  id: string;
  earliestStage: number;
  earliestStepOrd: number;
  origIdx: number;
  leafId?: string;
  children: MergeNode[];
}

/**
 * Pure single-source-of-truth projection from a Recipe into RecipeTables / Cooking for Engineers
 * nested Tabular Recipe Notation (TRN).
 *
 * Invariants:
 * 1. Every recipe ingredient appears as exactly one row, ordered by the merge hierarchy
 *    so combined streams stay vertically contiguous.
 * 2. Every recipe step appears in the table (transitively merging previously combined
 *    ingredient streams into a single vertical rowSpan block, or in unlinkedSteps if it
 *    references no ingredients or collides in the same stage).
 * 3. Unoccupied cells are cleanly merged into vertical `blank` blocks (no arrow/dash clutter).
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
  const origIdxById = new Map(recipe.ingredients.map((i, idx) => [i.id, idx]));

  // Track earliest stage/step for each ingredient
  const firstUse = new Map<string, { stage: number; stepOrd: number }>();
  for (const ing of recipe.ingredients) {
    firstUse.set(ing.id, { stage: Number.MAX_SAFE_INTEGER, stepOrd: Number.MAX_SAFE_INTEGER });
  }
  sortedSteps.forEach((step, stepOrd) => {
    for (const ingId of step.ingredientIds) {
      const prev = firstUse.get(ingId);
      if (prev && (step.stageIndex < prev.stage || (step.stageIndex === prev.stage && stepOrd < prev.stepOrd))) {
        firstUse.set(ingId, { stage: step.stageIndex, stepOrd });
      }
    }
  });

  // Union-Find + Merge Tree to track transitive ingredient stream combinations
  const parent = new Map<string, string>();
  const nodeByRoot = new Map<string, MergeNode>();
  const membersByRoot = new Map<string, Set<string>>();

  for (const ing of recipe.ingredients) {
    const fu = firstUse.get(ing.id)!;
    const origIdx = origIdxById.get(ing.id) ?? 0;
    parent.set(ing.id, ing.id);
    nodeByRoot.set(ing.id, {
      id: ing.id,
      earliestStage: fu.stage,
      earliestStepOrd: fu.stepOrd,
      origIdx,
      leafId: ing.id,
      children: [],
    });
    membersByRoot.set(ing.id, new Set([ing.id]));
  }

  const findRoot = (id: string): string => {
    let cur = id;
    while (parent.get(cur) !== cur) {
      cur = parent.get(cur)!;
    }
    let x = id;
    while (parent.get(x) !== cur) {
      const next = parent.get(x)!;
      parent.set(x, cur);
      x = next;
    }
    return cur;
  };

  // Expanded ingredient set per step (snapshot at the stage where the step executes)
  const expandedMembersByStepId = new Map<string, string[]>();

  // Group steps by stage so steps within the same stage don't accidentally pull in each other's
  // disjoint merges unless they directly share an ingredient.
  const stepsByStage = new Map<number, Array<{ step: RecipeStep; stepOrd: number }>>();
  sortedSteps.forEach((step, stepOrd) => {
    const list = stepsByStage.get(step.stageIndex) ?? [];
    list.push({ step, stepOrd });
    stepsByStage.set(step.stageIndex, list);
  });

  for (const stage of stages) {
    const stageSteps = stepsByStage.get(stage.stageIndex) ?? [];
    for (const { step, stepOrd } of stageSteps) {
      const validIds = Array.from(new Set(step.ingredientIds.filter((id) => ingById.has(id))));
      if (validIds.length === 0) continue;

      // Collect all distinct current roots touched by this step
      const rootSet = new Set<string>();
      for (const id of validIds) {
        rootSet.add(findRoot(id));
      }
      const roots = Array.from(rootSet);

      // Union all touched roots into a single combined stream
      const combinedMembers = new Set<string>();
      const childNodes: MergeNode[] = [];
      for (const r of roots) {
        for (const m of membersByRoot.get(r)!) {
          combinedMembers.add(m);
        }
        childNodes.push(nodeByRoot.get(r)!);
      }

      if (roots.length > 1) {
        childNodes.sort((a, b) => {
          if (a.earliestStage !== b.earliestStage) return a.earliestStage - b.earliestStage;
          if (a.earliestStepOrd !== b.earliestStepOrd) return a.earliestStepOrd - b.earliestStepOrd;
          return a.origIdx - b.origIdx;
        });

        const primaryRoot = childNodes[0]!.id;
        const mergedNode: MergeNode = {
          id: primaryRoot,
          earliestStage: Math.min(...childNodes.map((n) => n.earliestStage)),
          earliestStepOrd: Math.min(...childNodes.map((n) => n.earliestStepOrd), stepOrd),
          origIdx: Math.min(...childNodes.map((n) => n.origIdx)),
          children: childNodes,
        };

        for (const r of roots) {
          parent.set(r, primaryRoot);
          if (r !== primaryRoot) {
            nodeByRoot.delete(r);
            membersByRoot.delete(r);
          }
        }
        nodeByRoot.set(primaryRoot, mergedNode);
        membersByRoot.set(primaryRoot, combinedMembers);
      }

      expandedMembersByStepId.set(step.id, Array.from(combinedMembers));
    }
  }

  // Produce contiguous leaf ordering from the final merge forest
  const topNodes = Array.from(nodeByRoot.values()).sort((a, b) => {
    if (a.earliestStage !== b.earliestStage) return a.earliestStage - b.earliestStage;
    if (a.earliestStepOrd !== b.earliestStepOrd) return a.earliestStepOrd - b.earliestStepOrd;
    return a.origIdx - b.origIdx;
  });

  const orderedIngredientIds: string[] = [];
  const collectLeaves = (node: MergeNode) => {
    if (node.leafId) {
      orderedIngredientIds.push(node.leafId);
      return;
    }
    for (const child of node.children) {
      collectLeaves(child);
    }
  };
  for (const n of topNodes) {
    collectLeaves(n);
  }

  const orderedIngredients = orderedIngredientIds.map((id) => ingById.get(id)!);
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

    const expandedIds = expandedMembersByStepId.get(step.id) ?? [];
    const validRowIndices = Array.from(
      new Set(
        expandedIds
          .filter((id) => rowIndexByIngId.has(id))
          .map((id) => rowIndexByIngId.get(id)!)
      )
    ).sort((a, b) => a - b);

    if (validRowIndices.length === 0) {
      unlinkedSteps.push(step);
      continue;
    }

    // Group into contiguous unoccupied row runs so HTML rowspan is always valid
    const runs: number[][] = [];
    for (const r of validRowIndices) {
      if (occupied.has(keyOf(r, col))) continue;
      const lastRun = runs[runs.length - 1];
      if (lastRun && lastRun[lastRun.length - 1]! + 1 === r) {
        lastRun.push(r);
      } else {
        runs.push([r]);
      }
    }

    if (runs.length === 0) {
      // Every referenced ingredient row in this stage column is already occupied by an earlier step;
      // preserve the step in unlinkedSteps so the CFE view never silently drops a step.
      unlinkedSteps.push(step);
      continue;
    }

    const isSplit = runs.length > 1;
    const isMerge = validRowIndices.length > 1;

    for (const run of runs) {
      const startRow = run[0]!;
      const span = run.length;
      for (const r of run) {
        occupied.add(keyOf(r, col));
      }
      rows[startRow]!.cells[col] = {
        kind: 'step',
        stepId: step.id,
        stageLabel: step.stageLabel,
        instruction: step.instruction,
        durationMin: step.durationMin,
        rowSpan: span,
        colSpan: 1,
        isMerge,
        mergeGroupLabel: isSplit ? `Linked step (${step.stageLabel})` : undefined,
      };
    }
  }

  // Fill unoccupied positions with vertically merged `blank` cells (matching RecipeTables)
  for (let c = 0; c < stages.length; c++) {
    let r = 0;
    while (r < rows.length) {
      if (occupied.has(keyOf(r, c))) {
        r++;
        continue;
      }
      const startRow = r;
      while (r < rows.length && !occupied.has(keyOf(r, c))) {
        occupied.add(keyOf(r, c));
        r++;
      }
      rows[startRow]!.cells[c] = {
        kind: 'blank',
        rowSpan: r - startRow,
        colSpan: 1,
        isMerge: false,
      };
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
