import { useMemo, useState } from 'react';
import { CheckSquare, Square, Clock, Edit3 } from 'lucide-react';
import type { Recipe } from '../../shared/types.js';
import { buildCfeTable } from '../../shared/cfe.js';
import { SecondaryButton } from './ui/index.js';

interface Props {
  recipe: Recipe;
  servings: number;
  onOpenEditor: () => void;
}

/**
 * Editorial Cooking for Engineers (TRN) tabular recipe matrix.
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
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <p className="text-xs text-umber">
          Ingredients ordered by first use · tap rows to check off · steps merge left to right
        </p>
        <SecondaryButton size="sm" onClick={onOpenEditor}>
          <Edit3 className="h-3.5 w-3.5 stroke-[1.75]" />
          Edit steps &amp; merges
        </SecondaryButton>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-rule bg-ivory shadow-[var(--shadow-card)]">
        <table className="w-full min-w-[640px] border-collapse text-xs">
          <thead>
            <tr className="bg-linen text-left text-umber">
              <th className="border-b border-r border-rule px-3.5 py-3 font-semibold text-ink">
                Ingredient
              </th>
              <th className="border-b border-r border-rule px-3.5 py-3 text-right font-semibold text-ink">
                Qty
              </th>
              {table.stages.map((stage, idx) => (
                <th
                  key={stage.stageIndex}
                  className="border-b border-r border-rule px-3.5 py-3 font-medium last:border-r-0"
                >
                  <span className="tabular-nums text-ash">Stage {idx + 1} · </span>
                  <span className="font-semibold text-ink">{stage.label}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row) => {
              const done = Boolean(checkedIngs[row.ingredient.id]);
              return (
                <tr key={row.ingredient.id} className={done ? 'opacity-50' : ''}>
                  <td className="border-b border-r border-rule bg-ivory px-3.5 py-3 align-middle">
                    <button
                      type="button"
                      onClick={() => toggleIng(row.ingredient.id)}
                      className="flex w-full items-center gap-2 text-left text-ink"
                    >
                      {done ? (
                        <CheckSquare className="h-4 w-4 shrink-0 stroke-[1.75] text-herb" />
                      ) : (
                        <Square className="h-4 w-4 shrink-0 stroke-[1.5] text-ash" />
                      )}
                      <span className={done ? 'line-through text-ash' : 'font-medium'}>
                        {row.ingredient.name}
                        {row.ingredient.prepNote ? (
                          <span className="ml-1 font-normal text-ash">
                            ({row.ingredient.prepNote})
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </td>
                  <td className="whitespace-nowrap border-b border-r border-rule bg-ivory px-3.5 py-3 text-right font-mono text-umber tabular-nums align-middle">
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
                          className={`border-b border-r border-rule px-3.5 py-3 text-center align-middle last:border-r-0 ${
                            cell.isMerge
                              ? 'border-l-2 border-l-copper bg-copper-soft/65 font-medium text-ink'
                              : 'bg-linen/60 text-ink'
                          }`}
                        >
                          <div className="space-y-1.5">
                            {cell.mergeGroupLabel && (
                              <div className="inline-block rounded-md bg-ivory px-2 py-0.5 text-[11px] font-medium text-copper ring-1 ring-copper/20">
                                {cell.mergeGroupLabel}
                              </div>
                            )}
                            <div className="leading-relaxed">{cell.instruction}</div>
                            {cell.durationMin ? (
                              <div className="inline-flex items-center gap-1 rounded-md border border-rule bg-ivory px-2 py-0.5 text-[11px] font-medium tabular-nums text-umber">
                                <Clock className="h-3 w-3 stroke-[1.5]" />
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
                        className="border-b border-r border-rule/70 px-3 py-2.5 text-center text-ash/70 align-middle last:border-r-0"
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
        <div className="rounded-2xl border border-rule bg-ivory p-4 shadow-[var(--shadow-card)]">
          <div className="mb-1.5 text-xs font-semibold text-ink">
            Additional notes and steps
          </div>
          <ul className="list-disc space-y-1 pl-5 text-xs text-umber">
            {table.unlinkedSteps.map((s) => (
              <li key={s.id}>
                <span className="font-medium text-ink">{s.stageLabel}:</span> {s.instruction}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
