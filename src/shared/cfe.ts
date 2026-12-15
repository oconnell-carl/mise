import type { Recipe, RecipeIngredient, RecipeStep } from './types.js';
import { formatQuantity, formatUnitConversion, scaleQuantity } from './units.js';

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
  videoTimestampSec?: number;
  rowSpan: number;
  colSpan: number;
  isMerge: boolean;
  mergeGroupLabel?: string;
}

export interface CfeRow {
  ingredient: RecipeIngredient;
  scaledQtyDisplay: string;
  convertedQtyDisplay: string | null;
  cells: Record<number, CfeCell>;
}

export interface CfeTable {
  stages: CfeStageColumn[];
  rows: CfeRow[];
  unlinkedSteps: RecipeStep[];
}

export interface CookalongStageCell extends CfeCell {
  isFinalStage: boolean;
}

export interface CookalongRow {
  ingredient: RecipeIngredient;
  scaledQtyDisplay: string;
  convertedQtyDisplay: string | null;
  firstStepCol: number;
  ingredientColSpan: number;
  stageCells: Record<number, CookalongStageCell>;
}

export interface CookalongLayout {
  stages: CfeStageColumn[];
  rows: CookalongRow[];
  prepSteps: RecipeStep[];
  extraSteps: RecipeStep[];
  totalColumns: number;
}

interface MergeNode {
  id: string;
  earliestStage: number;
  earliestStepOrd: number;
  origIdx: number;
  leafId?: string;
  children: MergeNode[];
}

export function buildCfeTable(recipe: Recipe, targetServings?: number): CfeTable {
  const safeServings = targetServings && targetServings > 0 ? targetServings : recipe.servings;
  const sortedSteps = [...recipe.steps].sort((a, b) => a.stageIndex - b.stageIndex);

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

  const expandedMembersByStepId = new Map<string, string[]>();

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

      const rootSet = new Set<string>();
      for (const id of validIds) {
        rootSet.add(findRoot(id));
      }
      const roots = Array.from(rootSet);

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

  const rows: CfeRow[] = orderedIngredients.map((ing) => {
    const scaledQty = scaleQuantity(ing.quantity, recipe.servings, safeServings);
    return {
      ingredient: ing,
      scaledQtyDisplay: formatQuantity(scaledQty, ing.unit),
      convertedQtyDisplay: formatUnitConversion(scaledQty, ing.unit),
      cells: {},
    };
  });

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
        videoTimestampSec: step.videoTimestampSec,
        rowSpan: span,
        colSpan: 1,
        isMerge,
        mergeGroupLabel: isSplit ? `Linked step (${step.stageLabel})` : undefined,
      };
    }
  }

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

export function buildCookalongLayout(table: CfeTable): CookalongLayout {
  const rowCount = table.rows.length;
  const stageCount = table.stages.length;
  const stepCovered = new Set<string>();
  const keyOf = (r: number, c: number) => `${r}:${c}`;

  for (let r = 0; r < rowCount; r++) {
    const row = table.rows[r]!;
    for (let c = 0; c < stageCount; c++) {
      const cell = row.cells[c];
      if (cell && cell.kind === 'step') {
        for (let dr = 0; dr < cell.rowSpan; dr++) {
          for (let dc = 0; dc < cell.colSpan; dc++) {
            stepCovered.add(keyOf(r + dr, c + dc));
          }
        }
      }
    }
  }

  const firstStepColByRow: number[] = Array.from({ length: rowCount }, (_, r) => {
    for (let c = 0; c < stageCount; c++) {
      if (stepCovered.has(keyOf(r, c))) {
        return c;
      }
    }
    return stageCount;
  });

  const rows: CookalongRow[] = table.rows.map((row, r) => {
    const firstStepCol = firstStepColByRow[r]!;
    const stageCells: Record<number, CookalongStageCell> = {};
    for (let c = 0; c < stageCount; c++) {
      const cell = row.cells[c];
      if (cell && cell.kind === 'step') {
        stageCells[c] = {
          ...cell,
          isFinalStage: c + cell.colSpan >= stageCount,
        };
      }
    }
    return {
      ingredient: row.ingredient,
      scaledQtyDisplay: row.scaledQtyDisplay,
      convertedQtyDisplay: row.convertedQtyDisplay,
      firstStepCol,
      ingredientColSpan: 1 + firstStepCol,
      stageCells,
    };
  });

  for (let c = 0; c < stageCount; c++) {
    let r = 0;
    while (r < rowCount) {
      const needsTrailingBlank =
        c >= firstStepColByRow[r]! && !stepCovered.has(keyOf(r, c));
      if (!needsTrailingBlank) {
        r++;
        continue;
      }
      const startRow = r;
      while (
        r < rowCount &&
        c >= firstStepColByRow[r]! &&
        !stepCovered.has(keyOf(r, c))
      ) {
        r++;
      }
      rows[startRow]!.stageCells[c] = {
        kind: 'blank',
        rowSpan: r - startRow,
        colSpan: 1,
        isMerge: false,
        isFinalStage: c === stageCount - 1,
      };
    }
  }

  const prepSteps = table.unlinkedSteps.filter((s) => s.ingredientIds.length === 0);
  const extraSteps = table.unlinkedSteps.filter((s) => s.ingredientIds.length > 0);

  return {
    stages: table.stages,
    rows,
    prepSteps,
    extraSteps,
    totalColumns: 1 + stageCount,
  };
}

export function formatCfeSubtitle(recipe: Recipe, targetServings?: number): string {
  const safeServings = targetServings && targetServings > 0 ? targetServings : recipe.servings;
  const totalMin = recipe.prepMin + recipe.cookMin;
  const appliances = recipe.appliances
    .map((app) => app.replace(/-/g, ' '))
    .map((label) => (label ? `${label[0]!.toUpperCase()}${label.slice(1)}` : ''))
    .filter(Boolean);

  const parts: string[] = [`Serves ${safeServings}`];
  if (totalMin > 0) {
    parts.push(`${totalMin} min`);
  }
  if (appliances.length > 0) {
    parts.push(appliances.join(', '));
  }
  parts.push('Read left to right: each box combines everything to its left.');
  return parts.join(' · ');
}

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
