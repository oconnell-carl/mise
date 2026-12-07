import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Clock,
  Copy,
  Download,
  Edit3,
  FileCode2,
  FileText,
  Printer,
} from 'lucide-react';
import type { Recipe } from '../../shared/types.js';
import { buildCfeTable } from '../../shared/cfe.js';
import {
  formatCfeTableHtml,
  formatCfeTableMarkdown,
  slugifyFilename,
} from '../../shared/export.js';
import {
  copyTextToClipboard,
  downloadTextFile,
  openPrintableHtml,
} from '../download.js';
import { SecondaryButton } from './ui/index.js';

interface Props {
  recipe: Recipe;
  servings: number;
  onOpenEditor: () => void;
}

/**
 * RecipeTables / Cooking for Engineers nested prep table.
 * Compact bold-quantity ingredients down the left; cooking steps converge
 * left-to-right with true transitive rowSpan merges and progressive column tinting.
 * Tap any ingredient or step cell to mark it done while cooking.
 */
export function CfeTableView({ recipe, servings, onOpenEditor }: Props) {
  const [checkedIngs, setCheckedIngs] = useState<Record<string, boolean>>({});
  const [checkedSteps, setCheckedSteps] = useState<Record<string, boolean>>({});
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  const table = useMemo(() => buildCfeTable(recipe, servings), [recipe, servings]);

  useEffect(() => {
    setCheckedIngs({});
    setCheckedSteps({});
  }, [recipe.id]);

  useEffect(() => {
    if (!showExportMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setShowExportMenu(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowExportMenu(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showExportMenu]);

  const prepSteps = useMemo(
    () => table.unlinkedSteps.filter((s) => s.ingredientIds.length === 0),
    [table.unlinkedSteps]
  );
  const extraSteps = useMemo(
    () => table.unlinkedSteps.filter((s) => s.ingredientIds.length > 0),
    [table.unlinkedSteps]
  );

  const toggleIng = (id: string) => {
    setCheckedIngs((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleStep = (stepKey: string) => {
    setCheckedSteps((prev) => ({ ...prev, [stepKey]: !prev[stepKey] }));
  };

  const flashFeedback = (msg: string) => {
    setExportFeedback(msg);
    window.setTimeout(() => setExportFeedback(null), 2200);
  };

  const baseFilename = `${slugifyFilename(recipe.title)}-recipe-table`;

  const handleDownloadHtml = () => {
    setShowExportMenu(false);
    const html = formatCfeTableHtml(recipe, servings);
    downloadTextFile(`${baseFilename}.html`, html, 'text/html;charset=utf-8');
    flashFeedback('Saved HTML table');
  };

  const handleDownloadMarkdown = () => {
    setShowExportMenu(false);
    const md = formatCfeTableMarkdown(recipe, servings);
    downloadTextFile(`${baseFilename}.md`, md, 'text/markdown;charset=utf-8');
    flashFeedback('Saved Markdown');
  };

  const handleCopyMarkdown = async () => {
    setShowExportMenu(false);
    try {
      const md = formatCfeTableMarkdown(recipe, servings);
      await copyTextToClipboard(md);
      flashFeedback('Copied table as Markdown');
    } catch {
      flashFeedback('Could not copy to clipboard');
    }
  };

  const handlePrint = () => {
    setShowExportMenu(false);
    const html = formatCfeTableHtml(recipe, servings);
    openPrintableHtml(html, `${baseFilename}.html`);
  };

  const totalColumns = 1 + table.stages.length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <p className="text-xs text-umber">
          Tap ingredients or steps to check off · flows left to right
        </p>

        <div className="flex items-center gap-2">
          {exportFeedback && (
            <span className="rounded-md bg-herb-soft px-2 py-1 text-[11px] font-medium text-herb">
              {exportFeedback}
            </span>
          )}

          {/* Export dropdown */}
          <div className="relative" ref={exportMenuRef}>
            <SecondaryButton
              size="sm"
              aria-haspopup="menu"
              aria-expanded={showExportMenu}
              onClick={() => setShowExportMenu((v) => !v)}
            >
              <Download className="h-3.5 w-3.5 stroke-[1.75]" />
              Export
              <ChevronDown
                className={`h-3.5 w-3.5 text-ash transition-transform duration-150 ${
                  showExportMenu ? 'rotate-180' : ''
                }`}
              />
            </SecondaryButton>

            {showExportMenu && (
              <div
                role="menu"
                aria-label="Export recipe table"
                className="absolute right-0 z-30 mt-1.5 w-52 overflow-hidden rounded-xl border border-rule bg-ivory py-1 text-ink shadow-[var(--shadow-floating)]"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleDownloadHtml}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-ink transition-colors hover:bg-linen"
                >
                  <FileCode2 className="h-3.5 w-3.5 stroke-[1.75] text-copper" />
                  <span>Download HTML table</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleDownloadMarkdown}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-ink transition-colors hover:bg-linen"
                >
                  <FileText className="h-3.5 w-3.5 stroke-[1.75] text-umber" />
                  <span>Download Markdown (.md)</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleCopyMarkdown}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-ink transition-colors hover:bg-linen"
                >
                  <Copy className="h-3.5 w-3.5 stroke-[1.75] text-umber" />
                  <span>Copy as Markdown</span>
                </button>
                <div className="my-1 border-t border-rule" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={handlePrint}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-ink transition-colors hover:bg-linen"
                >
                  <Printer className="h-3.5 w-3.5 stroke-[1.75] text-umber" />
                  <span>Print / Save as PDF</span>
                </button>
              </div>
            )}
          </div>

          <SecondaryButton size="sm" onClick={onOpenEditor}>
            <Edit3 className="h-3.5 w-3.5 stroke-[1.75]" />
            Edit
          </SecondaryButton>
        </div>
      </div>

      {/* RecipeTables-style border-ruled nested prep matrix */}
      <div className="overflow-x-auto rounded-2xl border border-rule bg-ivory shadow-[var(--shadow-card)]">
        <table className="w-full min-w-[540px] border-collapse text-[13px] leading-snug">
          <tbody>
            {/* Global upfront prep rows spanning the full matrix width */}
            {prepSteps.map((step) => {
              const stepKey = `prep:${step.id}`;
              const done = Boolean(checkedSteps[stepKey]);
              return (
                <tr key={stepKey}>
                  <td
                    colSpan={totalColumns}
                    className="border-b border-rule bg-linen/80 p-0 text-left align-middle"
                  >
                    <button
                      type="button"
                      onClick={() => toggleStep(stepKey)}
                      aria-pressed={done}
                      className={`flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left transition-opacity duration-150 hover:bg-stone/50 ${
                        done ? 'opacity-45 line-through' : ''
                      }`}
                    >
                      <span className="shrink-0 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ash">
                        prep
                      </span>
                      <span className="text-xs text-ink">{step.instruction}</span>
                    </button>
                  </td>
                </tr>
              );
            })}

            {/* Ingredient rows + converging step columns */}
            {table.rows.map((row) => {
              const ingDone = Boolean(checkedIngs[row.ingredient.id]);
              return (
                <tr key={row.ingredient.id}>
                  {/* Single compact bold-qty + ingredient cell (sticky on horizontal scroll) */}
                  <td className="sticky left-0 z-10 w-[180px] min-w-[165px] max-w-[230px] border-b border-r border-rule bg-ivory p-0 align-middle">
                    <button
                      type="button"
                      onClick={() => toggleIng(row.ingredient.id)}
                      aria-pressed={ingDone}
                      className={`block w-full px-3 py-2.5 text-left transition-colors duration-150 hover:bg-linen/70 ${
                        ingDone ? 'text-ash line-through opacity-50' : 'text-ink'
                      }`}
                    >
                      <strong className="font-semibold tabular-nums">
                        {row.scaledQtyDisplay}
                      </strong>{' '}
                      <span>{row.ingredient.name}</span>
                      {row.ingredient.prepNote ? (
                        <span className="text-xs text-ash">
                          , {row.ingredient.prepNote}
                        </span>
                      ) : null}
                    </button>
                  </td>

                  {/* Merged stage step cells & clean blank cells */}
                  {table.stages.map((stage, colIdx) => {
                    const cell = row.cells[colIdx];
                    if (!cell) return null; // Covered by a vertical rowSpan above

                    if (cell.kind === 'step') {
                      const stepKey = `${cell.stepId ?? stage.stageIndex}:${row.ingredient.id}:${colIdx}`;
                      const stepDone = Boolean(checkedSteps[stepKey]);
                      const tintPct = Math.min(26, 7 + colIdx * 4);

                      return (
                        <td
                          key={stage.stageIndex}
                          rowSpan={cell.rowSpan}
                          colSpan={cell.colSpan}
                          style={{
                            backgroundColor: stepDone
                              ? 'var(--color-linen)'
                              : `color-mix(in srgb, var(--color-copper) ${tintPct}%, var(--color-ivory))`,
                          }}
                          className="min-w-[135px] border-b border-r border-rule p-0 text-center align-middle last:border-r-0 transition-colors duration-150"
                        >
                          <button
                            type="button"
                            onClick={() => toggleStep(stepKey)}
                            aria-pressed={stepDone}
                            className={`flex h-full w-full flex-col items-center justify-center gap-1.5 px-3 py-3 text-center transition-opacity duration-150 hover:brightness-[0.98] ${
                              stepDone ? 'opacity-45' : ''
                            }`}
                          >
                            {cell.mergeGroupLabel && (
                              <span className="inline-block rounded bg-ivory/90 px-1.5 py-0.5 text-[10px] font-medium text-copper ring-1 ring-copper/20">
                                {cell.mergeGroupLabel}
                              </span>
                            )}
                            <span
                              className={`leading-relaxed text-ink ${
                                stepDone ? 'line-through text-ash' : ''
                              }`}
                            >
                              {cell.instruction}
                            </span>
                            <div className="flex flex-wrap items-center justify-center gap-1.5">
                              {cell.durationMin ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-rule/80 bg-ivory/90 px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums text-umber">
                                  <Clock className="h-2.5 w-2.5 stroke-[1.75]" />
                                  {cell.durationMin}m
                                </span>
                              ) : null}
                              {stepDone && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-herb px-1.5 py-0.5 text-[10px] font-medium text-ivory">
                                  <Check className="h-2.5 w-2.5 stroke-[2.5]" />
                                  Done
                                </span>
                              )}
                            </div>
                          </button>
                        </td>
                      );
                    }

                    // Clean vertically-merged blank cell (no arrows or dashes)
                    return (
                      <td
                        key={stage.stageIndex}
                        rowSpan={cell.rowSpan}
                        colSpan={cell.colSpan}
                        className="border-b border-r border-rule/80 bg-linen/55 last:border-r-0"
                        aria-hidden="true"
                      />
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {extraSteps.length > 0 && (
        <div className="rounded-2xl border border-rule bg-ivory p-4 shadow-[var(--shadow-card)]">
          <div className="mb-1.5 text-xs font-semibold text-ink">
            Additional notes and steps
          </div>
          <ul className="list-disc space-y-1 pl-5 text-xs text-umber">
            {extraSteps.map((s) => (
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
