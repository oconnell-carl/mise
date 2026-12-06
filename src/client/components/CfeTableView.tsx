import { useMemo, useState } from 'react';
import { CheckSquare, Square, Clock, Edit3 } from 'lucide-react';
import type { Recipe } from '../../shared/types.js';
import { buildCfeTable } from '../../shared/cfe.js';

interface Props {
  recipe: Recipe;
  servings: number;
  onOpenEditor: () => void;
}

/**
 * Clean read-only Cooking for Engineers (TRN) tabular recipe view.
 * Ingredients flow down the left with tap-to-check mise en place;
 * cooking steps flow left-to-right with true vertical rowSpan merges.
 */
export function CfeTableView({ recipe, servings, onOpenEditor }: Props) {
  const [checkedIngs, setCheckedIngs] = useState<Record<string, boolean>>({});
  const table = useMemo(() => buildCfeTable(recipe, servings), [recipe, servings]);

  const toggleIng = (id: string) => {
    setCheckedIngs((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-stone-400">
          Ingredients ordered by first use · tap rows to check off mise en place · steps merge left → right
        </p>
        <button
          type="button"
          onClick={onOpenEditor}
          className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-800 px-3 py-1.5 text-xs font-medium text-stone-200 hover:bg-stone-700"
        >
          <Edit3 className="h-3.5 w-3.5" />
          Edit Steps &amp; Merges
        </button>
      </div>

      <div className="overflow-x-auto rounded-xl border border-stone-800 bg-stone-900/60">
        <table className="w-full min-w-[640px] border-collapse text-xs">
          <thead>
            <tr className="bg-stone-900 text-left text-stone-400">
              <th className="border border-stone-800 px-3 py-2.5 font-semibold">Ingredient</th>
              <th className="border border-stone-800 px-3 py-2.5 text-right font-semibold">Qty</th>
              {table.stages.map((stage, idx) => (
                <th key={stage.stageIndex} className="border border-stone-800 px-3 py-2.5 font-semibold">
                  <span className="text-stone-500">Stage {idx + 1} · </span>
                  <span className="text-stone-200">{stage.label}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row) => {
              const done = Boolean(checkedIngs[row.ingredient.id]);
              return (
                <tr key={row.ingredient.id} className={done ? 'opacity-50' : ''}>
                  <td className="border border-stone-800 bg-stone-950/70 px-3 py-2.5 align-middle">
                    <button
                      type="button"
                      onClick={() => toggleIng(row.ingredient.id)}
                      className="flex w-full items-center gap-2 text-left text-stone-100"
                    >
                      {done ? (
                        <CheckSquare className="h-4 w-4 shrink-0 text-emerald-400" />
                      ) : (
                        <Square className="h-4 w-4 shrink-0 text-stone-500" />
                      )}
                      <span className={done ? 'line-through' : 'font-medium'}>
                        {row.ingredient.name}
                        {row.ingredient.prepNote ? (
                          <span className="ml-1 font-normal text-stone-400">({row.ingredient.prepNote})</span>
                        ) : null}
                      </span>
                    </button>
                  </td>
                  <td className="whitespace-nowrap border border-stone-800 bg-stone-950/70 px-3 py-2.5 text-right font-mono text-stone-300 align-middle">
                    {row.scaledQtyDisplay}
                  </td>
                  {table.stages.map((stage, colIdx) => {
                    const cell = row.cells[colIdx];
                    if (!cell) return null; // Covered by a vertical rowSpan above
                    if (cell.kind === 'step') {
                      return (
                        <td
                          key={stage.stageIndex}
                          rowSpan={cell.rowSpan}
                          colSpan={cell.colSpan}
                          className={`border border-stone-800 px-3 py-2.5 text-center align-middle ${
                            cell.isMerge
                              ? 'border-l-2 border-l-amber-400/80 bg-amber-950/25 font-medium text-stone-100'
                              : 'bg-stone-800/60 text-stone-200'
                          }`}
                        >
                          <div className="space-y-1">
                            {cell.mergeGroupLabel && (
                              <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-400">
                                {cell.mergeGroupLabel}
                              </div>
                            )}
                            <div>{cell.instruction}</div>
                            {cell.durationMin ? (
                              <div className="inline-flex items-center gap-1 rounded-full bg-stone-900/80 px-2 py-0.5 text-[10px] text-stone-400">
                                <Clock className="h-2.5 w-2.5" />
                                {cell.durationMin}m
                              </div>
                            ) : null}
                          </div>
                        </td>
                      );
                    }
                    return (
                      <td
                        key={stage.stageIndex}
                        className="border border-stone-800/60 px-3 py-2 text-center text-stone-600 align-middle"
                      >
                        {cell.kind === 'pass' ? '→' : '—'}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {table.unlinkedSteps.length > 0 && (
        <div className="rounded-xl border border-stone-800 bg-stone-900/60 p-3">
          <div className="mb-1.5 text-xs font-semibold text-stone-300">Additional notes / steps</div>
          <ul className="list-disc space-y-1 pl-5 text-xs text-stone-300">
            {table.unlinkedSteps.map((s) => (
              <li key={s.id}>
                <span className="font-medium text-stone-200">{s.stageLabel}:</span> {s.instruction}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
