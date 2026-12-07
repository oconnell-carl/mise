import { useMemo, useState } from 'react';
import { Check, Clock, Edit3 } from 'lucide-react';
import type { Recipe } from '../../shared/types.js';
import { buildCfeTable } from '../../shared/cfe.js';
import { SecondaryButton } from './ui/index.js';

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
        <p className="text-xs text-sage">
          Ingredients ordered by first use · tap rows to check off mise en place · steps merge left → right
        </p>
        <SecondaryButton size="sm" onClick={onOpenEditor}>
          <Edit3 className="h-3.5 w-3.5" />
          Edit Steps &amp; Merges
        </SecondaryButton>
      </div>

      <div className="overflow-x-auto rounded-3xl border border-border-warm bg-surface shadow-[var(--shadow-card)]">
        <table className="w-full min-w-[640px] border-collapse text-xs">
          <thead>
            <tr className="bg-forest text-left text-white">
              <th className="border-r border-forest-soft px-3.5 py-3 font-semibold">Ingredient</th>
              <th className="border-r border-forest-soft px-3.5 py-3 text-right font-semibold">Qty</th>
              {table.stages.map((stage, idx) => (
                <th
                  key={stage.stageIndex}
                  className="border-r border-forest-soft px-3.5 py-3 font-semibold last:border-r-0"
                >
                  <span className="text-lime/80">Stage {idx + 1} · </span>
                  <span className="text-white">{stage.label}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row) => {
              const done = Boolean(checkedIngs[row.ingredient.id]);
              return (
                <tr key={row.ingredient.id} className={done ? 'opacity-55' : ''}>
                  <td className="border border-border-warm bg-surface px-3.5 py-2.5 align-middle">
                    <button
                      type="button"
                      onClick={() => toggleIng(row.ingredient.id)}
                      className="flex w-full items-center gap-2.5 text-left text-forest"
                    >
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition ${
                          done
                            ? 'border-forest bg-forest text-lime'
                            : 'border-border-warm bg-cream text-transparent'
                        }`}
                      >
                        <Check className="h-3 w-3 stroke-[3]" />
                      </span>
                      <span className={done ? 'line-through text-sage' : 'font-semibold text-forest'}>
                        {row.ingredient.name}
                        {row.ingredient.prepNote ? (
                          <span className="ml-1 font-normal text-sage">({row.ingredient.prepNote})</span>
                        ) : null}
                      </span>
                    </button>
                  </td>
                  <td className="whitespace-nowrap border border-border-warm bg-cream/60 px-3.5 py-2.5 text-right font-semibold tabular-nums text-forest align-middle">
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
                          className={`border border-border-warm px-3.5 py-2.5 text-center align-middle ${
                            cell.isMerge
                              ? 'border-l-4 border-l-forest bg-lime-soft/75 font-medium text-forest'
                              : 'bg-cream/55 text-forest'
                          }`}
                        >
                          <div className="space-y-1.5">
                            {cell.mergeGroupLabel && (
                              <div className="text-[10px] font-bold uppercase tracking-wider text-forest/80">
                                {cell.mergeGroupLabel}
                              </div>
                            )}
                            <div className="leading-relaxed">{cell.instruction}</div>
                            {cell.durationMin ? (
                              <div className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-[10px] font-semibold tabular-nums text-forest ring-1 ring-border-warm">
                                <Clock className="h-2.5 w-2.5 text-sage" />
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
                        className="border border-border-warm/70 bg-surface px-3 py-2 text-center text-sage-light align-middle"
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
        <div className="rounded-3xl border border-border-warm bg-surface p-4 shadow-[var(--shadow-card)]">
          <div className="mb-1.5 text-xs font-bold text-forest">Additional notes / steps</div>
          <ul className="list-disc space-y-1 pl-5 text-xs text-sage">
            {table.unlinkedSteps.map((s) => (
              <li key={s.id}>
                <span className="font-semibold text-forest">{s.stageLabel}:</span> {s.instruction}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
