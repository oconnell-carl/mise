import { describe, it, expect } from 'vitest';
import {
  buildCfeTable,
  buildCookalongLayout,
  deriveCfeStepsFromText,
  formatCfeSubtitle,
} from '../src/shared/cfe.js';
import { formatUnitConversion } from '../src/shared/units.js';
import { buildSeedRecipes } from '../src/server/seedData.js';

const recipes = buildSeedRecipes('2026-12-06T00:00:00.000Z');

describe('Cooking for Engineers (buildCfeTable)', () => {
  it('preserves every ingredient and every step with vertical rowSpan merges', () => {
    const tuscan = recipes.find((r) => r.id === 'tuscan-chicken-pasta')!;
    const table = buildCfeTable(tuscan, 4);

    expect(table.rows).toHaveLength(tuscan.ingredients.length);
    const rowIds = new Set(table.rows.map((r) => r.ingredient.id));
    expect(rowIds).toEqual(new Set(tuscan.ingredients.map((i) => i.id)));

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

    const finalColIdx = table.stages.length - 1;
    const finalStepCells = table.rows
      .map((r) => r.cells[finalColIdx])
      .filter((c) => c && c.kind === 'step');

    expect(finalStepCells).toHaveLength(1);
    expect(finalStepCells[0]!.rowSpan).toBe(aglio.ingredients.length);
    expect(finalStepCells[0]!.mergeGroupLabel).toBeUndefined();

    const col0Blanks = table.rows
      .map((r) => r.cells[0])
      .filter((c) => c && c.kind === 'blank');
    expect(col0Blanks).toHaveLength(1);
    expect(col0Blanks[0]!.rowSpan).toBe(2);
  });

  it('builds a Cookalong staircase layout that stretches ingredient rows cleanly into first-use steps across all seeded recipes', () => {
    for (const recipe of recipes) {
      const table = buildCfeTable(recipe, recipe.servings);
      const layout = buildCookalongLayout(table);
      const totalCols = 1 + layout.stages.length;
      expect(layout.totalColumns).toBe(totalCols);
      expect(layout.rows).toHaveLength(recipe.ingredients.length);

      const coverage: number[][] = Array.from({ length: layout.rows.length }, () =>
        Array<number>(totalCols).fill(0)
      );

      layout.rows.forEach((row, r) => {
        expect(row.ingredientColSpan).toBe(1 + row.firstStepCol);
        for (let gc = 0; gc < row.ingredientColSpan; gc++) {
          coverage[r]![gc]! += 1;
        }
        for (let c = 0; c < layout.stages.length; c++) {
          const cell = row.stageCells[c];
          if (!cell) continue;
          if (cell.kind === 'blank') {
            expect(c).toBeGreaterThanOrEqual(row.firstStepCol);
          }
          for (let dr = 0; dr < cell.rowSpan; dr++) {
            for (let dc = 0; dc < cell.colSpan; dc++) {
              coverage[r + dr]![1 + c + dc]! += 1;
            }
          }
        }
      });

      for (let r = 0; r < layout.rows.length; r++) {
        for (let gc = 0; gc < totalCols; gc++) {
          expect(coverage[r]![gc]).toBe(1);
        }
      }
    }

    const aglio = recipes.find((r) => r.id === 'babish-aglio-e-olio')!;
    const aglioLayout = buildCookalongLayout(buildCfeTable(aglio, 4));
    expect(aglioLayout.rows.some((r) => r.ingredientColSpan > 1)).toBe(true);
    const finalColIdx = aglioLayout.stages.length - 1;
    const finalCell = aglioLayout.rows[0]!.stageCells[finalColIdx];
    expect(finalCell?.kind).toBe('step');
    expect(finalCell?.isFinalStage).toBe(true);
    expect(aglioLayout.rows[0]!.stageCells[0]?.isFinalStage).toBe(false);
  });

  it('formats accurate metric/US unit conversions and CFE card subtitles', () => {
    expect(formatUnitConversion(500, 'g')).toBe('1.1 lb');
    expect(formatUnitConversion(450, 'g')).toBe('1 lb');
    expect(formatUnitConversion(100, 'g')).toBe('3.5 oz');
    expect(formatUnitConversion(1, 'kg')).toBe('2.2 lb');
    expect(formatUnitConversion(240, 'ml')).toBe('1 cup');
    expect(formatUnitConversion(120, 'ml')).toBe('1/2 cup');
    expect(formatUnitConversion(60, 'ml')).toBe('1/4 cup');
    expect(formatUnitConversion(15, 'ml')).toBe('1 tbsp');
    expect(formatUnitConversion(2, 'tbsp')).toBe('30 ml');
    expect(formatUnitConversion(1, 'tsp')).toBe('5 ml');
    expect(formatUnitConversion(1, 'can')).toBe('14.1 oz');
    expect(formatUnitConversion(3, 'clove')).toBeNull();
    expect(formatUnitConversion(2, 'pcs')).toBeNull();
    expect(formatUnitConversion(0, 'g')).toBeNull();

    const tuscan = recipes.find((r) => r.id === 'tuscan-chicken-pasta')!;
    const t4 = buildCfeTable(tuscan, 4);
    const chicken = t4.rows.find((r) => r.ingredient.ingredientId === 'chicken-breast')!;
    expect(chicken.scaledQtyDisplay).toBe('500 g');
    expect(chicken.convertedQtyDisplay).toBe('1.1 lb');

    const subtitle = formatCfeSubtitle(tuscan, 4);
    expect(subtitle).toContain('Serves 4');
    expect(subtitle).toContain('Read left to right: each box combines everything to its left.');
  });
});
