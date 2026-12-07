import { describe, it, expect } from 'vitest';
import { buildCfeTable, deriveCfeStepsFromText } from '../src/shared/cfe.js';
import { buildSeedRecipes } from '../src/server/seedData.js';

const recipes = buildSeedRecipes('2026-12-06T00:00:00.000Z');

describe('Cooking for Engineers (buildCfeTable)', () => {
  it('preserves every ingredient and every step with vertical rowSpan merges', () => {
    const tuscan = recipes.find((r) => r.id === 'tuscan-chicken-pasta')!;
    const table = buildCfeTable(tuscan, 4);

    // Every ingredient appears exactly once
    expect(table.rows).toHaveLength(tuscan.ingredients.length);
    const rowIds = new Set(table.rows.map((r) => r.ingredient.id));
    expect(rowIds).toEqual(new Set(tuscan.ingredients.map((i) => i.id)));

    // Every step appears in either cells or unlinkedSteps
    const renderedStepIds = new Set<string>();
    let hasMergeCell = false;
    for (const row of table.rows) {
      for (const cell of Object.values(row.cells)) {
        if (cell.kind === 'step' && cell.stepId) {
          renderedStepIds.add(cell.stepId);
          if (cell.rowSpan > 1 && cell.isMerge) hasMergeCell = true;
        }
      }
    }
    for (const s of table.unlinkedSteps) renderedStepIds.add(s.id);

    expect(renderedStepIds).toEqual(new Set(tuscan.steps.map((s) => s.id)));
    expect(hasMergeCell).toBe(true);
  });

  it('scales displayed quantities when targetServings changes', () => {
    const tuscan = recipes.find((r) => r.id === 'tuscan-chicken-pasta')!;
    const t4 = buildCfeTable(tuscan, 4);
    const t2 = buildCfeTable(tuscan, 2);

    const chicken4 = t4.rows.find((r) => r.ingredient.ingredientId === 'chicken-breast')!;
    const chicken2 = t2.rows.find((r) => r.ingredient.ingredientId === 'chicken-breast')!;
    expect(chicken4.scaledQtyDisplay).toBe('500 g');
    expect(chicken2.scaledQtyDisplay).toBe('250 g');
  });

  it('auto-derives CFE steps from plain text without dropping any ingredient', () => {
    const ings = [
      { id: 'ing-1', ingredientId: 'onion', name: 'Brown onions', quantity: 1, unit: 'pcs' as const, orderIndex: 0 },
      { id: 'ing-2', ingredientId: 'garlic', name: 'Garlic bulbs', quantity: 2, unit: 'clove' as const, orderIndex: 1 },
      { id: 'ing-3', ingredientId: 'spinach', name: 'Baby spinach', quantity: 100, unit: 'g' as const, orderIndex: 2 },
    ];
    const steps = deriveCfeStepsFromText(ings, [
      'Chop onions and garlic and fry for 5 minutes.',
      'Stir in greens and serve hot.',
    ]);
    expect(steps).toHaveLength(2);
    const covered = new Set(steps.flatMap((s) => s.ingredientIds));
    expect(covered).toEqual(new Set(['ing-1', 'ing-2', 'ing-3']));
  });

  it('preserves colliding same-column steps in unlinkedSteps instead of dropping them (F2 regression)', () => {
    const recipe = {
      id: 'collide-test',
      title: 'Collide Test',
      description: '',
      servings: 2,
      prepMin: 5,
      cookMin: 5,
      isFavorite: false,
      dietaryTags: [],
      appliances: ['hob' as const],
      ingredients: [
        { id: 'ing-1', ingredientId: 'onion', name: 'Brown onions', quantity: 1, unit: 'pcs' as const, orderIndex: 0 },
      ],
      steps: [
        { id: 's1', stageIndex: 0, stageLabel: 'Prep', instruction: 'Chop the onion.', ingredientIds: ['ing-1'] },
        { id: 's2', stageIndex: 0, stageLabel: 'Prep', instruction: 'Fry the onion.', ingredientIds: ['ing-1'] },
      ],
      createdAt: '2026-12-06T00:00:00.000Z',
      updatedAt: '2026-12-06T00:00:00.000Z',
    };

    const table = buildCfeTable(recipe, 2);
    const renderedIds = new Set<string>();
    for (const row of table.rows) {
      for (const cell of Object.values(row.cells)) {
        if (cell.kind === 'step' && cell.stepId) renderedIds.add(cell.stepId);
      }
    }
    for (const s of table.unlinkedSteps) renderedIds.add(s.id);
    expect(renderedIds).toEqual(new Set(['s1', 's2']));
  });

  it('transitively merges combined ingredient streams into unified RecipeTables rowSpans without split cells', () => {
    const aglio = recipes.find((r) => r.id === 'babish-aglio-e-olio')!;
    const table = buildCfeTable(aglio, 4);

    // Final stage (col 2: Finish) should converge all 6 rows into a single rowSpan=6 cell
    const finalColIdx = table.stages.length - 1;
    const finalStepCells = table.rows
      .map((r) => r.cells[finalColIdx])
      .filter((c) => c && c.kind === 'step');

    expect(finalStepCells).toHaveLength(1);
    expect(finalStepCells[0]!.rowSpan).toBe(aglio.ingredients.length);
    expect(finalStepCells[0]!.mergeGroupLabel).toBeUndefined();

    // Unoccupied cells in earlier columns should be cleanly merged `blank` cells
    const col0Blanks = table.rows
      .map((r) => r.cells[0])
      .filter((c) => c && c.kind === 'blank');
    expect(col0Blanks).toHaveLength(1);
    expect(col0Blanks[0]!.rowSpan).toBe(2);
  });
});
