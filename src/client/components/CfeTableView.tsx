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
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <p className="text-xs text-[#5B655D]">
          Ingredients ordered by first use · tap rows to check off · steps merge left → right
        </p>
        <button
          type="button"
          onClick={onOpenEditor}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#E4E1D8] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#132A1B] shadow-xs transition hover:bg-[#EEF6C7]/60"
        >
          <Edit3 className="h-3.5 w-3.5" />
          Edit Steps &amp; Merges
        </button>
      </div>

      <div className="overflow-x-auto rounded-3xl border border-[#ECEAE3] bg-white shadow-[0_2px_12px_rgba(19,42,27,0.04)]">
        <table className="w-full min-w-[640px] border-collapse text-xs">
          <thead>
            <tr className="bg-[#F6F5F0] text-left text-[#5B655D]">
              <th className="border-b border-r border-[#ECEAE3] px-3.5 py-3 font-semibold text-[#132A1B]">
                Ingredient
              </th>
              <th className="border-b border-r border-[#ECEAE3] px-3.5 py-3 text-right font-semibold text-[#132A1B]">
                Qty
              </th>
              {table.stages.map((stage, idx) => (
                <th
                  key={stage.stageIndex}
                  className="border-b border-r border-[#ECEAE3] px-3.5 py-3 font-semibold last:border-r-0"
                >
                  <span className="text-[#7B847D]">Stage {idx + 1} · </span>
                  <span className="text-[#132A1B]">{stage.label}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row) => {
              const done = Boolean(checkedIngs[row.ingredient.id]);
              return (
                <tr key={row.ingredient.id} className={done ? 'opacity-50' : ''}>
                  <td className="border-b border-r border-[#ECEAE3] bg-white px-3.5 py-3 align-middle">
                    <button
                      type="button"
                      onClick={() => toggleIng(row.ingredient.id)}
                      className="flex w-full items-center gap-2 text-left text-[#132A1B]"
                    >
                      {done ? (
                        <CheckSquare className="h-4 w-4 shrink-0 text-[#5B7A14]" />
                      ) : (
                        <Square className="h-4 w-4 shrink-0 text-[#B3B9B2]" />
                      )}
                      <span className={done ? 'line-through text-[#6C756D]' : 'font-medium'}>
                        {row.ingredient.name}
                        {row.ingredient.prepNote ? (
                          <span className="ml-1 font-normal text-[#6C756D]">
                            ({row.ingredient.prepNote})
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </td>
                  <td className="whitespace-nowrap border-b border-r border-[#ECEAE3] bg-white px-3.5 py-3 text-right font-mono text-[#5B655D] align-middle">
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
                          className={`border-b border-r border-[#ECEAE3] px-3.5 py-3 text-center align-middle last:border-r-0 ${
                            cell.isMerge
                              ? 'border-l-2 border-l-[#8DAE20] bg-[#F4F9DC] font-medium text-[#132A1B]'
                              : 'bg-[#FAFAF7] text-[#24382A]'
                          }`}
                        >
                          <div className="space-y-1.5">
                            {cell.mergeGroupLabel && (
                              <div className="inline-block rounded-full bg-[#EEF6C7] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#2D4B1E]">
                                {cell.mergeGroupLabel}
                              </div>
                            )}
                            <div className="leading-relaxed">{cell.instruction}</div>
                            {cell.durationMin ? (
                              <div className="inline-flex items-center gap-1 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-medium text-[#5B655D] ring-1 ring-[#E4E1D8]">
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
                        className="border-b border-r border-[#F0EFE9] px-3 py-2.5 text-center text-[#B9BFB8] align-middle last:border-r-0"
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
        <div className="rounded-2xl border border-[#ECEAE3] bg-white p-4 shadow-[0_2px_8px_rgba(19,42,27,0.03)]">
          <div className="mb-1.5 text-xs font-semibold text-[#132A1B]">
            Additional notes / steps
          </div>
          <ul className="list-disc space-y-1 pl-5 text-xs text-[#5B655D]">
            {table.unlinkedSteps.map((s) => (
              <li key={s.id}>
                <span className="font-semibold text-[#132A1B]">{s.stageLabel}:</span> {s.instruction}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
