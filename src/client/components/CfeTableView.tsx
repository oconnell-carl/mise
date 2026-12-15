import { useMemo, useRef, useState } from 'react';
import { useDismissableLayers } from '../hooks/useDismissableLayers.js';
import { useTransientValue } from '../hooks/useTransientValue.js';
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileCode2,
  FileImage,
  FileText,
  Play,
  Printer,
} from 'lucide-react';
import type {
  KitchenTimerDescriptor,
  KitchenTimerState,
} from '../../shared/kitchenTimers.js';
import type { Recipe } from '../../shared/types.js';
import {
  buildCfeTable,
  buildCookalongLayout,
  formatCfeSubtitle,
} from '../../shared/cfe.js';
import {
  formatCfeTableHtml,
  formatCfeTableMarkdown,
  slugifyFilename,
} from '../../shared/export.js';
import {
  buildYouTubeTimestampUrl,
  formatTimestamp,
} from '../../shared/youtube.js';
import {
  copyTextToClipboard,
  downloadBlob,
  downloadTextFile,
  openPrintableHtml,
} from '../download.js';
import { renderCfeCardPngBlob } from '../cfePng.js';
import { safeExternalUrl } from '../recipeDisplay.js';
import { KitchenTimerPill } from './KitchenTimerPill.js';
import { PrimaryButton, SecondaryButton } from './ui/index.js';

interface Props {
  recipe: Recipe;
  servings: number;
  storeSummary?: string;
  onOpenEditor: () => void;
  timers?: Record<string, KitchenTimerState>;
  onToggleTimer?: (descriptor: KitchenTimerDescriptor) => void;
  onRestartTimer?: (id: string) => void;
  onDismissTimer?: (id: string) => void;
}

export function CfeTableView({
  recipe,
  servings,
  storeSummary,
  onOpenEditor,
  timers = {},
  onToggleTimer,
  onRestartTimer,
  onDismissTimer,
}: Props) {
  const [prevRecipeId, setPrevRecipeId] = useState(recipe.id);
  const [checkedIngs, setCheckedIngs] = useState<Record<string, boolean>>({});
  const [checkedSteps, setCheckedSteps] = useState<Record<string, boolean>>({});
  const [showConversions, setShowConversions] = useState(false);
  const [inkSaver, setInkSaver] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);
  const [exportFeedback, flashFeedback] = useTransientValue<string | null>(null, 2200);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  if (prevRecipeId !== recipe.id) {
    setPrevRecipeId(recipe.id);
    setCheckedIngs({});
    setCheckedSteps({});
  }

  const layout = useMemo(
    () => buildCookalongLayout(buildCfeTable(recipe, servings)),
    [recipe, servings]
  );

  const subtitle = useMemo(() => formatCfeSubtitle(recipe, servings), [recipe, servings]);

  const safeSourceUrl = safeExternalUrl(recipe.sourceUrl);
  const sourceHostLabel = useMemo(() => {
    if (!safeSourceUrl) return undefined;
    try {
      return new URL(safeSourceUrl).hostname.replace(/^www\./, '');
    } catch {
      return undefined;
    }
  }, [safeSourceUrl]);

  const dismissLayers = useMemo(
    () => [
      {
        ref: exportMenuRef,
        open: showExportMenu,
        onDismiss: () => setShowExportMenu(false),
      },
    ],
    [showExportMenu]
  );
  useDismissableLayers(dismissLayers);

  const toggleIng = (id: string) => {
    setCheckedIngs((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleStep = (stepKey: string) => {
    setCheckedSteps((prev) => ({ ...prev, [stepKey]: !prev[stepKey] }));
  };

  const baseFilename = `${slugifyFilename(recipe.title)}-recipe-table`;

  const htmlExportOptions = {
    showConversions,
    inkSaver,
    storeSummary,
    safeSourceUrl,
  };

  const handleDownloadPng = async () => {
    setShowExportMenu(false);
    setExportingPng(true);
    try {
      const blob = await renderCfeCardPngBlob(recipe, servings, {
        showConversions,
        inkSaver,
        storeSummary,
        sourceHostLabel,
      });
      downloadBlob(`${baseFilename}.png`, blob);
      flashFeedback('Saved PNG card');
    } catch {
      flashFeedback('Could not export PNG');
    } finally {
      setExportingPng(false);
    }
  };

  const handleDownloadHtml = () => {
    setShowExportMenu(false);
    const html = formatCfeTableHtml(recipe, servings, htmlExportOptions);
    downloadTextFile(`${baseFilename}.html`, html, 'text/html;charset=utf-8');
    flashFeedback('Saved HTML table');
  };

  const handleDownloadMarkdown = () => {
    setShowExportMenu(false);
    const md = formatCfeTableMarkdown(recipe, servings, { showConversions });
    downloadTextFile(`${baseFilename}.md`, md, 'text/markdown;charset=utf-8');
    flashFeedback('Saved Markdown');
  };

  const handleCopyMarkdown = async () => {
    setShowExportMenu(false);
    try {
      const md = formatCfeTableMarkdown(recipe, servings, { showConversions });
      await copyTextToClipboard(md);
      flashFeedback('Copied table as Markdown');
    } catch {
      flashFeedback('Could not copy to clipboard');
    }
  };

  const handlePrint = () => {
    setShowExportMenu(false);
    const html = formatCfeTableHtml(recipe, servings, htmlExportOptions);
    openPrintableHtml(html, `${baseFilename}.html`);
  };

  const cardSurfaceClass = inkSaver
    ? 'border-ink/25 bg-white text-ink shadow-none'
    : 'border-rule bg-ivory text-ink shadow-[var(--shadow-card)]';

  const gridBorderClass = inkSaver ? 'border-[#222222]' : 'border-ink-soft';

  return (
    <div className="space-y-3">
      <div
        role="toolbar"
        aria-label="Engineers Table controls"
        className="flex flex-wrap items-center justify-between gap-2 px-0.5"
      >
        <div className="flex flex-wrap items-center gap-2">
          <SecondaryButton size="sm" onClick={onOpenEditor}>
            <Edit3 className="h-3.5 w-3.5 stroke-[1.75]" />
            Edit
          </SecondaryButton>

          <button
            type="button"
            role="switch"
            aria-checked={showConversions}
            onClick={() => setShowConversions((v) => !v)}
            className="inline-flex items-center gap-2 rounded-xl border border-rule bg-ivory px-3 py-1.5 text-xs font-medium text-ink transition-colors duration-150 hover:bg-stone/70"
          >
            <span>Show conversions</span>
            <span
              aria-hidden="true"
              className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors duration-150 ${
                showConversions ? 'bg-copper' : 'bg-rule'
              }`}
            >
              <span
                className={`inline-block h-3 w-3 rounded-full bg-ivory shadow-xs transition-transform duration-150 ${
                  showConversions ? 'translate-x-3.5' : 'translate-x-0.5'
                }`}
              />
            </span>
          </button>

          <button
            type="button"
            aria-pressed={inkSaver}
            onClick={() => setInkSaver((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors duration-150 ${
              inkSaver
                ? 'border-ink bg-ink text-ivory'
                : 'border-rule bg-ivory text-umber hover:bg-stone/70 hover:text-ink'
            }`}
          >
            <Printer className="h-3.5 w-3.5 stroke-[1.75]" />
            <span>Ink saver</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {exportFeedback && (
            <span className="rounded-md bg-herb-soft px-2 py-1 text-[11px] font-medium text-herb">
              {exportFeedback}
            </span>
          )}

          <div className="relative" ref={exportMenuRef}>
            <PrimaryButton
              size="sm"
              aria-haspopup="menu"
              aria-expanded={showExportMenu}
              disabled={exportingPng}
              onClick={() => setShowExportMenu((v) => !v)}
            >
              <Download className="h-3.5 w-3.5 stroke-[1.75]" />
              {exportingPng ? 'Exporting…' : 'Export'}
              <ChevronDown
                className={`h-3.5 w-3.5 text-ivory/80 transition-transform duration-150 ${
                  showExportMenu ? 'rotate-180' : ''
                }`}
              />
            </PrimaryButton>

            {showExportMenu && (
              <div
                role="menu"
                aria-label="Export recipe table"
                className="absolute right-0 z-30 mt-1.5 w-56 overflow-hidden rounded-xl border border-rule bg-ivory py-1 text-ink shadow-[var(--shadow-floating)]"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleDownloadPng}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-ink transition-colors hover:bg-linen"
                >
                  <FileImage className="h-3.5 w-3.5 stroke-[1.75] text-copper" />
                  <span>Download PNG card (.png)</span>
                </button>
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
        </div>
      </div>

      <article
        data-ink-saver={inkSaver ? 'true' : 'false'}
        className={`rounded-2xl border p-4 transition-colors duration-150 sm:p-6 ${cardSurfaceClass}`}
      >
        <header className="mb-3.5">
          <h2 className="font-display text-xl font-medium tracking-tight text-ink sm:text-2xl">
            {recipe.title}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-umber">{subtitle}</p>
        </header>

        <div className="overflow-x-auto pb-0.5">
          <table
            style={{ minWidth: `${220 + layout.stages.length * 155}px` }}
            className={`w-full border-collapse border-[1.5px] text-[13px] leading-snug ${gridBorderClass}`}
          >
            <colgroup>
              <col style={{ width: '220px', minWidth: '215px' }} />
              {layout.stages.map((stage) => (
                <col key={stage.stageIndex} style={{ minWidth: '150px' }} />
              ))}
            </colgroup>
            <tbody>
              {layout.prepSteps.map((step) => {
                const stepKey = `prep:${step.id}`;
                const done = Boolean(checkedSteps[stepKey]);
                const prepTimestampUrl = buildYouTubeTimestampUrl(
                  recipe.sourceUrl,
                  step.videoTimestampSec
                );
                return (
                  <tr key={stepKey}>
                    <td
                      colSpan={layout.totalColumns}
                      className={`border ${gridBorderClass} p-0 text-left align-middle ${
                        inkSaver ? 'bg-neutral-50' : 'bg-linen/80'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 pr-3">
                        <button
                          type="button"
                          onClick={() => toggleStep(stepKey)}
                          aria-pressed={done}
                          className={`flex flex-1 items-center gap-2.5 px-3.5 py-2.5 text-left transition-opacity duration-150 hover:bg-stone/40 ${
                            done ? 'opacity-45 line-through' : ''
                          }`}
                        >
                          <span className="shrink-0 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-ash">
                            prep
                          </span>
                          <span className="text-xs text-ink">{step.instruction}</span>
                        </button>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {prepTimestampUrl && step.videoTimestampSec !== undefined ? (
                            <a
                              href={prepTimestampUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`Watch ${step.stageLabel || 'Prep'} at ${formatTimestamp(step.videoTimestampSec)} on YouTube`}
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums transition-colors duration-150 ${
                                inkSaver
                                  ? 'border-ink/35 bg-white text-ink hover:bg-ink hover:text-white'
                                  : 'border-copper/35 bg-copper-soft text-copper hover:bg-copper hover:text-ivory'
                              }`}
                            >
                              <Play className="h-2.5 w-2.5 fill-current stroke-[1.75]" />
                              <span>{formatTimestamp(step.videoTimestampSec)}</span>
                            </a>
                          ) : null}
                          {step.durationMin && onToggleTimer && onRestartTimer && onDismissTimer ? (
                            <KitchenTimerPill
                              descriptor={{
                                id: step.id,
                                label: step.stageLabel || 'Prep',
                                durationMin: step.durationMin,
                              }}
                              timer={timers[step.id]}
                              compact
                              onToggleStartPause={onToggleTimer}
                              onRestart={onRestartTimer}
                              onDismiss={onDismissTimer}
                            />
                          ) : null}
                        </div>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {layout.rows.map((row) => {
                const ingDone = Boolean(checkedIngs[row.ingredient.id]);
                const ingBgClass = inkSaver
                  ? 'bg-white'
                  : ingDone
                    ? 'bg-linen/70'
                    : 'bg-[#F3EFE3]';
                return (
                  <tr key={row.ingredient.id}>
                    <td
                      colSpan={row.ingredientColSpan}
                      className={`border ${gridBorderClass} p-0 text-left align-middle transition-colors duration-150 ${
                        row.ingredientColSpan === 1 ? 'min-w-[215px]' : ''
                      } ${ingBgClass}`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleIng(row.ingredient.id)}
                        aria-pressed={ingDone}
                        className={`grid w-full grid-cols-[4.25rem_minmax(7.5rem,1fr)] items-baseline gap-2.5 px-3 py-2 text-left transition-opacity duration-150 hover:brightness-[0.98] ${
                          ingDone ? 'opacity-45 line-through' : ''
                        }`}
                      >
                        <span className="flex flex-col tabular-nums">
                          <strong
                            className={`font-semibold ${
                              inkSaver ? 'text-ink' : 'text-[#6B3B1E]'
                            }`}
                          >
                            {row.scaledQtyDisplay}
                          </strong>
                          {showConversions && row.convertedQtyDisplay ? (
                            <span className="mt-0.5 text-[11px] font-normal text-ash">
                              {row.convertedQtyDisplay}
                            </span>
                          ) : null}
                        </span>
                        <span className="min-w-0 break-words font-medium text-ink">
                          {row.ingredient.name}
                          {row.ingredient.prepNote ? (
                            <span className="text-xs font-normal text-ash">
                              , {row.ingredient.prepNote}
                            </span>
                          ) : null}
                        </span>
                      </button>
                    </td>

                    {layout.stages.map((stage, colIdx) => {
                      const cell = row.stageCells[colIdx];
                      if (!cell) return null;

                      if (cell.kind === 'step') {
                        const stepKey = `${cell.stepId ?? stage.stageIndex}:${row.ingredient.id}:${colIdx}`;
                        const stepDone = Boolean(checkedSteps[stepKey]);
                        const stepTitle = cell.stageLabel || stage.label;
                        const stepTimestampUrl = buildYouTubeTimestampUrl(
                          recipe.sourceUrl,
                          cell.videoTimestampSec
                        );
                        const hasCellPills = Boolean(
                          cell.durationMin ||
                            (stepTimestampUrl && cell.videoTimestampSec !== undefined)
                        );
                        const stepBgClass = inkSaver
                          ? stepDone
                            ? 'bg-neutral-50'
                            : 'bg-white'
                          : stepDone
                            ? 'bg-linen'
                            : cell.isFinalStage
                              ? 'bg-herb-soft'
                              : 'bg-ivory';

                        return (
                          <td
                            key={stage.stageIndex}
                            rowSpan={cell.rowSpan}
                            colSpan={cell.colSpan}
                            className={`min-w-[132px] border ${gridBorderClass} p-0 text-center align-middle transition-colors duration-150 ${stepBgClass}`}
                          >
                            <div className="flex h-full w-full flex-col items-center justify-center">
                              <button
                                type="button"
                                onClick={() => toggleStep(stepKey)}
                                aria-pressed={stepDone}
                                className={`flex w-full flex-1 flex-col items-center justify-center gap-1.5 px-3 pt-3 text-center transition-opacity duration-150 hover:brightness-[0.98] ${
                                  hasCellPills ? 'pb-1.5' : 'pb-3'
                                } ${stepDone ? 'opacity-45' : ''}`}
                              >
                                {cell.mergeGroupLabel && (
                                  <span className="inline-block rounded bg-ivory/90 px-1.5 py-0.5 text-[10px] font-medium text-copper ring-1 ring-copper/20">
                                    {cell.mergeGroupLabel}
                                  </span>
                                )}
                                <span
                                  className={`text-[13px] font-bold leading-snug text-ink ${
                                    stepDone ? 'line-through text-ash' : ''
                                  }`}
                                >
                                  {stepTitle}
                                </span>
                                <span
                                  className={`text-xs leading-relaxed text-ink-soft ${
                                    stepDone ? 'line-through text-ash' : ''
                                  }`}
                                >
                                  {cell.instruction}
                                </span>
                                {stepDone && (
                                  <span className="inline-flex items-center gap-0.5 rounded-full bg-herb px-1.5 py-0.5 text-[10px] font-medium text-ivory">
                                    <Check className="h-2.5 w-2.5 stroke-[2.5]" />
                                    Done
                                  </span>
                                )}
                              </button>
                              {hasCellPills ? (
                                <div className="flex flex-wrap items-center justify-center gap-1.5 px-3 pb-2.5 pt-0.5">
                                  {stepTimestampUrl && cell.videoTimestampSec !== undefined ? (
                                    <a
                                      href={stepTimestampUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      aria-label={`Watch ${stepTitle} at ${formatTimestamp(cell.videoTimestampSec)} on YouTube`}
                                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums transition-colors duration-150 ${
                                        inkSaver
                                          ? 'border-ink/35 bg-white text-ink hover:bg-ink hover:text-white'
                                          : cell.isFinalStage
                                            ? 'border-herb/35 bg-ivory text-herb hover:bg-herb hover:text-ivory'
                                            : 'border-copper/35 bg-copper-soft text-copper hover:bg-copper hover:text-ivory'
                                      }`}
                                    >
                                      <Play className="h-2.5 w-2.5 fill-current stroke-[1.75]" />
                                      <span>{formatTimestamp(cell.videoTimestampSec)}</span>
                                    </a>
                                  ) : null}
                                  {cell.durationMin ? (
                                    onToggleTimer && onRestartTimer && onDismissTimer ? (
                                      <KitchenTimerPill
                                        descriptor={{
                                          id: cell.stepId ?? stepKey,
                                          label: stepTitle,
                                          durationMin: cell.durationMin,
                                        }}
                                        timer={timers[cell.stepId ?? stepKey]}
                                        compact
                                        subtleTone={cell.isFinalStage && !inkSaver}
                                        onToggleStartPause={onToggleTimer}
                                        onRestart={onRestartTimer}
                                        onDismiss={onDismissTimer}
                                      />
                                    ) : (
                                      <span
                                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                                          cell.isFinalStage && !inkSaver
                                            ? 'border-herb/30 bg-ivory text-herb'
                                            : 'border-rule bg-linen text-umber'
                                        }`}
                                      >
                                        {cell.durationMin}m
                                      </span>
                                    )
                                  ) : null}
                                </div>
                              ) : null}
                            </div>
                          </td>
                        );
                      }

                      return (
                        <td
                          key={stage.stageIndex}
                          rowSpan={cell.rowSpan}
                          colSpan={cell.colSpan}
                          className={`border ${gridBorderClass} ${
                            inkSaver ? 'bg-neutral-50' : 'bg-linen/55'
                          }`}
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

        {layout.extraSteps.length > 0 && (
          <div className="mt-3.5 rounded-xl border border-rule bg-linen/50 p-3.5">
            <div className="mb-1.5 text-xs font-semibold text-ink">
              Additional notes and steps
            </div>
            <ul className="list-disc space-y-1 pl-5 text-xs text-umber">
              {layout.extraSteps.map((s) => {
                const extraTimestampUrl = buildYouTubeTimestampUrl(
                  recipe.sourceUrl,
                  s.videoTimestampSec
                );
                return (
                  <li key={s.id} className="flex flex-wrap items-center gap-2">
                    <span>
                      <span className="font-medium text-ink">{s.stageLabel}:</span> {s.instruction}
                    </span>
                    {extraTimestampUrl && s.videoTimestampSec !== undefined ? (
                      <a
                        href={extraTimestampUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Watch ${s.stageLabel} at ${formatTimestamp(s.videoTimestampSec)} on YouTube`}
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums transition-colors duration-150 ${
                          inkSaver
                            ? 'border-ink/35 bg-white text-ink hover:bg-ink hover:text-white'
                            : 'border-copper/35 bg-copper-soft text-copper hover:bg-copper hover:text-ivory'
                        }`}
                      >
                        <Play className="h-2.5 w-2.5 fill-current stroke-[1.75]" />
                        <span>{formatTimestamp(s.videoTimestampSec)}</span>
                      </a>
                    ) : null}
                    {s.durationMin && onToggleTimer && onRestartTimer && onDismissTimer ? (
                      <KitchenTimerPill
                        descriptor={{
                          id: s.id,
                          label: s.stageLabel,
                          durationMin: s.durationMin,
                        }}
                        timer={timers[s.id]}
                        compact
                        onToggleStartPause={onToggleTimer}
                        onRestart={onRestartTimer}
                        onDismiss={onDismissTimer}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        <footer className="mt-3.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-umber">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>Tap any ingredient or step to check off while cooking.</span>
            {safeSourceUrl && sourceHostLabel && (
              <a
                href={safeSourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-ink underline decoration-rule underline-offset-2 transition-colors hover:text-copper"
              >
                Source ({sourceHostLabel})
                <ExternalLink className="h-2.5 w-2.5 stroke-[1.75]" />
              </a>
            )}
          </div>
          {storeSummary && (
            <span className="font-medium tabular-nums text-umber">{storeSummary}</span>
          )}
        </footer>
      </article>
    </div>
  );
}
