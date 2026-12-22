import {
  AISLE_ORDER,
  type Recipe,
  type ShoppingListSummary,
} from './types.js';
import {
  buildCfeTable,
  buildCookalongLayout,
  formatCfeSubtitle,
} from './cfe.js';
import {
  countUnpricedItems,
  formatDisplayItemPrice,
  getDisplayItemName,
  getDisplayItemPrice,
  getDisplayItemQty,
} from './groceryList.js';
import { formatEur } from './units.js';
import { sanitizePublicHttpUrl } from './urlSafety.js';
import { buildYouTubeTimestampUrl, formatTimestamp } from './youtube.js';

export function slugifyFilename(input: string): string {
  return (
    input
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'export'
  );
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeCsvCell(raw: string): string {
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

export function escapeMdCell(raw: string): string {
  return raw
    .replace(/\r\n|\r|\n/g, ' ')
    .replace(/[\\|[\]<>]|!(?=\[)/g, (ch) => `\\${ch}`);
}

export function formatShoppingListMarkdown(
  summary: ShoppingListSummary,
  storeName: string,
  storePacks: boolean
): string {
  const totalEur = storePacks ? summary.totalBasketCostEur : summary.mealProportionalCostEur;
  const pricingLabel = storePacks ? 'Store packs' : 'Meal portions';
  const unpricedCount = countUnpricedItems(summary);
  const totalDetail =
    unpricedCount > 0 ? `${pricingLabel} · excludes ${unpricedCount} unpriced` : pricingLabel;
  const escapedStoreName = escapeMdCell(storeName);
  const lines: string[] = [
    `# Grocery List — ${escapedStoreName}`,
    '',
    `- **Week:** ${summary.weekStart}`,
    `- **Total:** ${formatEur(totalEur)} (${totalDetail})`,
    `- **Progress:** ${summary.checkedCount}/${summary.totalCount} items`,
  ];

  if (unpricedCount > 0) {
    const noun = unpricedCount === 1 ? 'item has' : 'items have';
    const verb = unpricedCount === 1 ? 'is' : 'are';
    lines.push(
      `- **Unpriced items:** ${unpricedCount} ${noun} no ${escapedStoreName} price yet and ${verb} excluded from the total`
    );
  }

  for (const aisle of AISLE_ORDER) {
    const items = summary.byAisle[aisle] ?? [];
    if (items.length === 0) continue;

    lines.push('');
    lines.push(`## ${aisle}`);
    lines.push('');
    for (const item of items) {
      const box = item.checked ? 'x' : ' ';
      const name = escapeMdCell(getDisplayItemName(item));
      const qty = getDisplayItemQty(item, storePacks);
      const price = formatDisplayItemPrice(item, storePacks);
      const detail = storePacks && !item.priceMissing ? ` (need ${item.displayQty})` : '';
      const meals =
        item.sourceRecipes.length > 0
          ? ` — _${item.sourceRecipes.map(escapeMdCell).join(', ')}_`
          : '';
      lines.push(`- [${box}] **${name}** — ${qty}${detail} · ${price}${meals}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

export function formatShoppingListCsv(
  summary: ShoppingListSummary,
  storeName: string,
  storePacks: boolean
): string {
  const header = [
    'Store',
    'Week',
    'Aisle',
    'Item',
    'Brand',
    'Quantity',
    'Meal Need',
    'Cost (EUR)',
    'Price Source',
    'Recipes',
    'Checked',
  ];
  const rows: string[] = [header.map(escapeCsvCell).join(',')];

  for (const aisle of AISLE_ORDER) {
    const items = summary.byAisle[aisle] ?? [];
    for (const item of items) {
      rows.push(
        [
          storeName,
          summary.weekStart,
          aisle,
          getDisplayItemName(item),
          item.brand ?? '',
          getDisplayItemQty(item, storePacks),
          item.displayQty,
          item.priceMissing ? '' : getDisplayItemPrice(item, storePacks).toFixed(2),
          item.priceMissing ? 'unpriced' : item.priceSource,
          item.sourceRecipes.join('; '),
          item.checked ? 'Yes' : 'No',
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }
  }

  return `${rows.join('\n')}\n`;
}

export function formatShoppingListHtml(
  summary: ShoppingListSummary,
  storeName: string,
  storePacks: boolean
): string {
  const totalEur = storePacks ? summary.totalBasketCostEur : summary.mealProportionalCostEur;
  const pricingLabel = storePacks ? 'Store packs' : 'Meal portions';
  const unpricedCount = countUnpricedItems(summary);
  const unpricedBannerHtml =
    unpricedCount > 0
      ? `<div class="notice">${unpricedCount} ${unpricedCount === 1 ? 'item has' : 'items have'} no ${escapeHtml(storeName)} price yet. The ${escapeHtml(formatEur(totalEur))} total excludes unpriced items.</div>`
      : '';

  const sections = AISLE_ORDER.map((aisle) => {
    const items = summary.byAisle[aisle] ?? [];
    if (items.length === 0) return '';
    const rowsHtml = items
      .map((item) => {
        const name = escapeHtml(getDisplayItemName(item));
        const qty = escapeHtml(getDisplayItemQty(item, storePacks));
        const price = escapeHtml(formatDisplayItemPrice(item, storePacks));
        const sub = [
          item.brand,
          storePacks && !item.priceMissing ? `Need ${item.displayQty}` : '',
          item.sourceRecipes.join(', '),
        ]
          .filter(Boolean)
          .join(' · ');
        return `<tr class="${item.checked ? 'done' : ''}">
          <td class="check">${item.checked ? '☑' : '☐'}</td>
          <td class="name"><div>${name}</div>${sub ? `<div class="sub">${escapeHtml(sub)}</div>` : ''}</td>
          <td class="qty">${qty}</td>
          <td class="price${item.priceMissing ? ' unpriced' : ''}">${price}</td>
        </tr>`;
      })
      .join('');
    return `<section>
      <h2>${escapeHtml(aisle)}</h2>
      <table><tbody>${rowsHtml}</tbody></table>
    </section>`;
  }).join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Grocery List — ${escapeHtml(storeName)} (${escapeHtml(summary.weekStart)})</title>
  <style>
    :root { --bg: #faf7f2; --paper: #fffdf9; --ink: #1f1b16; --muted: #6c6258; --rule: #e4dcd0; --accent: #b85d38; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 28px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: var(--bg); color: var(--ink); line-height: 1.45; }
    .sheet { max-width: 760px; margin: 0 auto; background: var(--paper); border: 1px solid var(--rule); border-radius: 14px; padding: 28px; }
    header { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; border-bottom: 1.5px solid var(--rule); padding-bottom: 14px; margin-bottom: 20px; }
    h1 { margin: 0; font-size: 24px; letter-spacing: -0.02em; }
    .meta { font-size: 12px; color: var(--muted); margin-top: 4px; }
    .total { text-align: right; }
    .total strong { font-size: 22px; color: var(--accent); display: block; }
    section { margin-bottom: 18px; break-inside: avoid; }
    h2 { margin: 0 0 8px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
    table { width: 100%; border-collapse: collapse; border: 1px solid var(--rule); border-radius: 10px; overflow: hidden; }
    td { padding: 8px 10px; border-bottom: 1px solid var(--rule); vertical-align: top; font-size: 13px; }
    tr:last-child td { border-bottom: none; }
    tr.done td { opacity: 0.5; text-decoration: line-through; }
    td.check { width: 26px; font-size: 15px; }
    td.qty { white-space: nowrap; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: var(--muted); text-align: right; }
    td.price { white-space: nowrap; font-weight: 600; text-align: right; width: 72px; }
    td.price.unpriced { color: #8c5a0d; font-size: 12px; }
    .notice { margin: -6px 0 16px; padding: 9px 12px; border-radius: 10px; border: 1px solid #e2c896; background: #fbf2df; color: var(--ink); font-size: 12px; }
    .sub { font-size: 11px; color: var(--muted); margin-top: 2px; }
    @media print { body { background: #fff; padding: 0; } .sheet { border: none; padding: 0; max-width: none; } }
  </style>
</head>
<body>
  <div class="sheet">
    <header>
      <div>
        <h1>Grocery List — ${escapeHtml(storeName)}</h1>
        <div class="meta">Week of ${escapeHtml(summary.weekStart)} · ${summary.totalCount} items · ${escapeHtml(pricingLabel)}</div>
      </div>
      <div class="total">
        <strong>${escapeHtml(formatEur(totalEur))}</strong>
        <span class="meta">${summary.checkedCount}/${summary.totalCount} checked${unpricedCount > 0 ? ` · excludes ${unpricedCount} unpriced` : ''}</span>
      </div>
    </header>
    ${unpricedBannerHtml}
    ${sections}
  </div>
</body>
</html>`;
}

export interface CfeMarkdownOptions {
  showConversions?: boolean;
}

export interface CfeHtmlOptions {
  showConversions?: boolean;
  inkSaver?: boolean;
  storeSummary?: string;
  safeSourceUrl?: string | null;
}

export function formatCfeTableMarkdown(
  recipe: Recipe,
  targetServings?: number,
  options?: CfeMarkdownOptions
): string {
  const safeServings = targetServings && targetServings > 0 ? targetServings : recipe.servings;
  const showConversions = Boolean(options?.showConversions);
  const table = buildCfeTable(recipe, safeServings);
  const totalMin = recipe.prepMin + recipe.cookMin;

  const escapedDescription = recipe.description
    ? escapeMdCell(recipe.description)
    : 'Cooking for Engineers tabular recipe';
  const lines: string[] = [
    `# ${escapeMdCell(recipe.title)}`,
    '',
    `> ${escapedDescription}`,
    '',
    `- **Serves:** ${safeServings} · **Time:** ${totalMin} min (${recipe.prepMin}m prep, ${recipe.cookMin}m cook)${recipe.cuisine ? ` · **Cuisine:** ${escapeMdCell(recipe.cuisine)}` : ''}`,
  ];

  const prepSteps = table.unlinkedSteps.filter((s) => s.ingredientIds.length === 0);
  const extraSteps = table.unlinkedSteps.filter((s) => s.ingredientIds.length > 0);

  if (prepSteps.length > 0) {
    lines.push('');
    lines.push('## Prep');
    for (const s of prepSteps) {
      const tsUrl = buildYouTubeTimestampUrl(recipe.sourceUrl, s.videoTimestampSec);
      const tsSuffix =
        tsUrl && s.videoTimestampSec !== undefined
          ? ` ([${formatTimestamp(s.videoTimestampSec)}](${tsUrl}))`
          : '';
      lines.push(`- ${escapeMdCell(s.instruction)}${tsSuffix}`);
    }
  }

  lines.push('');
  lines.push('## Engineer Table');
  lines.push('');

  const headers = ['Ingredient', ...table.stages.map((s, i) => s.label || `Step ${i + 1}`)];
  lines.push(`| ${headers.map(escapeMdCell).join(' | ')} |`);
  lines.push(`| ${headers.map(() => '---').join(' | ')} |`);

  const activeSpanByCol = new Map<number, { remaining: number; label: string }>();

  for (const row of table.rows) {
    const conv =
      showConversions && row.convertedQtyDisplay ? ` (${row.convertedQtyDisplay})` : '';
    const ingLabel = `**${row.scaledQtyDisplay}**${conv} ${escapeMdCell(row.ingredient.name)}${row.ingredient.prepNote ? `, _${escapeMdCell(row.ingredient.prepNote)}_` : ''}`;
    const cols: string[] = [ingLabel];

    for (let c = 0; c < table.stages.length; c++) {
      const cell = row.cells[c];
      if (cell) {
        if (cell.kind === 'step') {
          const dur = cell.durationMin ? ` (${cell.durationMin}m)` : '';
          const tsUrl = buildYouTubeTimestampUrl(recipe.sourceUrl, cell.videoTimestampSec);
          const tsSuffix =
            tsUrl && cell.videoTimestampSec !== undefined
              ? ` ([${formatTimestamp(cell.videoTimestampSec)}](${tsUrl}))`
              : '';
          const titlePrefix = cell.stageLabel ? `**${escapeMdCell(cell.stageLabel)}:** ` : '';
          const text = `${titlePrefix}${escapeMdCell(cell.instruction ?? '')}${dur}${tsSuffix}`;
          cols.push(text);
          if (cell.rowSpan > 1) {
            activeSpanByCol.set(c, { remaining: cell.rowSpan - 1, label: '↑' });
          } else {
            activeSpanByCol.delete(c);
          }
        } else {
          cols.push('');
          if (cell.rowSpan > 1) {
            activeSpanByCol.set(c, { remaining: cell.rowSpan - 1, label: '' });
          } else {
            activeSpanByCol.delete(c);
          }
        }
      } else {
        const span = activeSpanByCol.get(c);
        if (span && span.remaining > 0) {
          cols.push(span.label);
          span.remaining -= 1;
        } else {
          cols.push('');
        }
      }
    }

    lines.push(`| ${cols.join(' | ')} |`);
  }

  if (extraSteps.length > 0) {
    lines.push('');
    lines.push('## Additional Notes');
    for (const s of extraSteps) {
      lines.push(`- **${escapeMdCell(s.stageLabel)}:** ${escapeMdCell(s.instruction)}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

export function formatCfeTableHtml(
  recipe: Recipe,
  targetServings?: number,
  options?: CfeHtmlOptions
): string {
  const safeServings = targetServings && targetServings > 0 ? targetServings : recipe.servings;
  const showConversions = Boolean(options?.showConversions);
  const inkSaver = Boolean(options?.inkSaver);
  const table = buildCfeTable(recipe, safeServings);
  const layout = buildCookalongLayout(table);
  const subtitle = formatCfeSubtitle(recipe, safeServings);
  const safeHref = sanitizePublicHttpUrl(options?.safeSourceUrl, { allowLocalAsset: false });

  const prepRowsHtml = layout.prepSteps
    .map((s) => {
      const tsUrl = buildYouTubeTimestampUrl(recipe.sourceUrl, s.videoTimestampSec);
      const tsHtml =
        tsUrl && s.videoTimestampSec !== undefined
          ? ` <a class="ts-pill" href="${escapeHtml(tsUrl)}" target="_blank" rel="noopener noreferrer">&#9654; ${escapeHtml(formatTimestamp(s.videoTimestampSec))}</a>`
          : '';
      return `<tr><td class="cell prep-cell" colspan="${layout.totalColumns}"><span class="prep-tag">prep</span><span>${escapeHtml(s.instruction)}</span>${tsHtml}</td></tr>`;
    })
    .join('\n');

  const bodyRowsHtml = layout.rows
    .map((row) => {
      const convHtml =
        showConversions && row.convertedQtyDisplay
          ? `<span class="qty-conv">${escapeHtml(row.convertedQtyDisplay)}</span>`
          : '';
      const prepNoteHtml = row.ingredient.prepNote
        ? `<span class="prep-note">, ${escapeHtml(row.ingredient.prepNote)}</span>`
        : '';
      const ingCell = `<td class="cell ingredient-cell" colspan="${row.ingredientColSpan}"><div class="ing-inner"><span class="ing-qty"><strong>${escapeHtml(row.scaledQtyDisplay)}</strong>${convHtml}</span><span class="ing-name">${escapeHtml(row.ingredient.name)}${prepNoteHtml}</span></div></td>`;

      const stageCells = layout.stages
        .map((stage, colIdx) => {
          const cell = row.stageCells[colIdx];
          if (!cell) return '';
          if (cell.kind === 'step') {
            const finalClass = cell.isFinalStage ? ' is-final' : '';
            const titleText = cell.stageLabel || stage.label;
            const mergeBadgeHtml = cell.mergeGroupLabel
              ? `<div class="merge-badge">${escapeHtml(cell.mergeGroupLabel)}</div>`
              : '';
            const durHtml = cell.durationMin
              ? `<div class="dur">${cell.durationMin} min</div>`
              : '';
            const tsUrl = buildYouTubeTimestampUrl(recipe.sourceUrl, cell.videoTimestampSec);
            const tsHtml =
              tsUrl && cell.videoTimestampSec !== undefined
                ? `<a class="ts-pill" href="${escapeHtml(tsUrl)}" target="_blank" rel="noopener noreferrer">&#9654; ${escapeHtml(formatTimestamp(cell.videoTimestampSec))}</a>`
                : '';
            return `<td class="cell step-cell${finalClass}" rowspan="${cell.rowSpan}" colspan="${cell.colSpan}">${mergeBadgeHtml}<div class="step-title">${escapeHtml(titleText)}</div><div class="step-text">${escapeHtml(cell.instruction ?? '')}</div>${durHtml}${tsHtml}</td>`;
          }
          return `<td class="cell blank-cell" rowspan="${cell.rowSpan}" colspan="${cell.colSpan}"></td>`;
        })
        .join('');

      return `<tr>${ingCell}${stageCells}</tr>`;
    })
    .join('\n');

  const notesHtml =
    layout.extraSteps.length > 0
      ? `<div class="notes"><h2>Additional notes &amp; steps</h2><ul>${layout.extraSteps
          .map((s) => `<li><strong>${escapeHtml(s.stageLabel)}:</strong> ${escapeHtml(s.instruction)}</li>`)
          .join('')}</ul></div>`
      : '';

  const footerItems: string[] = [];
  if (recipe.description) {
    footerItems.push(`<span>${escapeHtml(recipe.description)}</span>`);
  }
  if (safeHref) {
    const hostLabel = new URL(safeHref).hostname.replace(/^www\./, '');
    footerItems.push(
      `<span>Source: <a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${escapeHtml(hostLabel)}</a></span>`
    );
  }
  if (options?.storeSummary) {
    footerItems.push(`<span class="foot-right">${escapeHtml(options.storeSummary)}</span>`);
  }
  const footerHtml =
    footerItems.length > 0 ? `<footer class="card-foot">${footerItems.join('')}</footer>` : '';

  const paletteVars = inkSaver
    ? '--canvas:#ffffff; --paper:#ffffff; --ing:#ffffff; --qty:#1f1a17; --final:#ffffff; --blank:#fafafa; --ink:#111111; --muted:#4a4a4a; --line:#222222; --rule:#cfcfcf; --pill-bg:#ffffff;'
    : '--canvas:#f5f2eb; --paper:#fcfbf8; --ing:#f3efe3; --qty:#6b3b1e; --final:#e7ede2; --blank:#f5f2eb; --ink:#1f1a17; --muted:#5c534b; --line:#342c27; --rule:#ddd6c9; --pill-bg:#f5f2eb;';

  return `<!doctype html>
<html lang="en"${inkSaver ? ' data-ink-saver="true"' : ''}>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(recipe.title)} — Recipe Table</title>
  <style>
    :root { ${paletteVars} }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; font-family: "Instrument Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: var(--canvas); color: var(--ink); line-height: 1.4; }
    .card { max-width: 1120px; margin: 0 auto; background: var(--paper); border: 1px solid var(--rule); border-radius: 16px; padding: 26px 28px 22px; box-shadow: 0 2px 12px rgba(31, 26, 23, 0.06); }
    header { margin-bottom: 16px; }
    h1 { margin: 0; font-family: "Fraunces", "Iowan Old Style", Georgia, serif; font-size: 28px; font-weight: 600; letter-spacing: -0.02em; color: var(--ink); }
    .sub { margin: 6px 0 0; font-size: 13px; color: var(--muted); }
    table.recipe-table { width: 100%; border-collapse: collapse; background: var(--paper); border: 1.5px solid var(--line); font-size: 13px; }
    .cell { border: 1px solid var(--line); padding: 0; vertical-align: middle; }
    .prep-cell { background: var(--blank); padding: 9px 12px; font-size: 12.5px; }
    .prep-tag { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); margin-right: 10px; }
    .ingredient-cell { background: var(--ing); text-align: left; }
    .ingredient-cell[colspan="1"] { min-width: 215px; }
    .ing-inner { display: grid; grid-template-columns: 72px minmax(120px, 1fr); gap: 10px; align-items: baseline; padding: 8px 11px; }
    .ing-qty { display: flex; flex-direction: column; font-variant-numeric: tabular-nums; }
    .ing-qty strong { font-weight: 700; color: var(--qty); }
    .qty-conv { font-size: 11px; color: var(--muted); margin-top: 1px; }
    .ing-name { font-weight: 500; color: var(--ink); overflow-wrap: break-word; }
    .prep-note { color: var(--muted); font-weight: 400; font-size: 12px; }
    .step-cell { background: var(--paper); text-align: center; padding: 12px 11px; min-width: 130px; }
    .step-cell.is-final { background: var(--final); }
    .merge-badge { display: inline-block; margin-bottom: 5px; padding: 1px 6px; border-radius: 4px; border: 1px solid var(--rule); font-size: 10px; font-weight: 600; color: var(--muted); }
    .step-title { font-weight: 700; font-size: 13.5px; color: var(--ink); margin-bottom: 5px; }
    .step-text { font-size: 12.5px; line-height: 1.45; color: var(--ink); }
    .dur { display: inline-block; margin-top: 8px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--rule); background: var(--pill-bg); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; font-weight: 600; color: var(--muted); }
    .ts-pill { display: inline-block; margin-top: 8px; margin-left: 6px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--rule); background: var(--pill-bg); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; font-weight: 600; color: var(--qty); text-decoration: none; }
    .blank-cell { background: var(--blank); }
    .notes { margin-top: 14px; border: 1px solid var(--rule); border-radius: 10px; padding: 12px 16px; font-size: 12.5px; }
    .notes h2 { margin: 0 0 6px; font-size: 12.5px; }
    .notes ul { margin: 0; padding-left: 18px; color: var(--muted); }
    .card-foot { margin-top: 14px; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px 16px; font-size: 12px; color: var(--muted); }
    .card-foot a { color: var(--ink); text-underline-offset: 2px; }
    .foot-right { font-variant-numeric: tabular-nums; font-weight: 500; }
    @media print {
      :root { --canvas:#ffffff; --paper:#ffffff; --ing:${inkSaver ? '#ffffff' : '#f3efe3'}; --final:${inkSaver ? '#ffffff' : '#e7ede2'}; --blank:#ffffff; }
      body { background: #ffffff; padding: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .card { border: none; box-shadow: none; padding: 0; max-width: none; }
      @page { size: landscape; margin: 12mm; }
    }
  </style>
</head>
<body>
  <div class="card">
    <header>
      <h1>${escapeHtml(recipe.title)}</h1>
      <p class="sub">${escapeHtml(subtitle)}</p>
    </header>
    <table class="recipe-table">
      <colgroup>
        <col style="width:220px;min-width:215px" />
        ${layout.stages.map(() => '<col style="min-width:145px" />').join('')}
      </colgroup>
      <tbody>
        ${prepRowsHtml}
        ${bodyRowsHtml}
      </tbody>
    </table>
    ${notesHtml}
    ${footerHtml}
  </div>
</body>
</html>`;
}
