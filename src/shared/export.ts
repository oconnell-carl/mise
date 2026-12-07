import {
  AISLE_ORDER,
  type Recipe,
  type ShoppingListSummary,
} from './types.js';
import { buildCfeTable } from './cfe.js';
import {
  getDisplayItemName,
  getDisplayItemPrice,
  getDisplayItemQty,
} from './groceryList.js';
import { formatEur } from './units.js';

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

function escapeMdCell(raw: string): string {
  return raw.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

/**
 * Generates a clean Obsidian/GitHub-compatible Markdown checklist for a weekly shopping list.
 */
export function formatShoppingListMarkdown(
  summary: ShoppingListSummary,
  storeName: string,
  storePacks: boolean
): string {
  const totalEur = storePacks ? summary.totalBasketCostEur : summary.mealProportionalCostEur;
  const pricingLabel = storePacks ? 'Store packs' : 'Meal portions';
  const lines: string[] = [
    `# Grocery List — ${storeName}`,
    '',
    `- **Week:** ${summary.weekStart}`,
    `- **Total:** ${formatEur(totalEur)} (${pricingLabel})`,
    `- **Progress:** ${summary.checkedCount}/${summary.totalCount} items`,
  ];

  for (const aisle of AISLE_ORDER) {
    const items = summary.byAisle[aisle] ?? [];
    if (items.length === 0) continue;

    lines.push('');
    lines.push(`## ${aisle}`);
    lines.push('');
    for (const item of items) {
      const box = item.checked ? 'x' : ' ';
      const name = getDisplayItemName(item);
      const qty = getDisplayItemQty(item, storePacks);
      const price = formatEur(getDisplayItemPrice(item, storePacks));
      const detail = storePacks ? ` (need ${item.displayQty})` : '';
      const meals = item.sourceRecipes.length > 0 ? ` — _${item.sourceRecipes.join(', ')}_` : '';
      lines.push(`- [${box}] **${name}** — ${qty}${detail} · ${price}${meals}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

/**
 * Generates an RFC-4180 CSV spreadsheet of the weekly shopping list.
 */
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
          getDisplayItemPrice(item, storePacks).toFixed(2),
          item.priceSource,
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

/**
 * Generates a self-contained printable HTML shopping list.
 */
export function formatShoppingListHtml(
  summary: ShoppingListSummary,
  storeName: string,
  storePacks: boolean
): string {
  const totalEur = storePacks ? summary.totalBasketCostEur : summary.mealProportionalCostEur;
  const pricingLabel = storePacks ? 'Store packs' : 'Meal portions';

  const sections = AISLE_ORDER.map((aisle) => {
    const items = summary.byAisle[aisle] ?? [];
    if (items.length === 0) return '';
    const rowsHtml = items
      .map((item) => {
        const name = escapeHtml(getDisplayItemName(item));
        const qty = escapeHtml(getDisplayItemQty(item, storePacks));
        const price = escapeHtml(formatEur(getDisplayItemPrice(item, storePacks)));
        const sub = [
          item.brand,
          storePacks ? `Need ${item.displayQty}` : '',
          item.sourceRecipes.join(', '),
        ]
          .filter(Boolean)
          .join(' · ');
        return `<tr class="${item.checked ? 'done' : ''}">
          <td class="check">${item.checked ? '☑' : '☐'}</td>
          <td class="name"><div>${name}</div>${sub ? `<div class="sub">${escapeHtml(sub)}</div>` : ''}</td>
          <td class="qty">${qty}</td>
          <td class="price">${price}</td>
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
        <span class="meta">${summary.checkedCount}/${summary.totalCount} checked</span>
      </div>
    </header>
    ${sections}
  </div>
</body>
</html>`;
}

/**
 * Generates a Markdown export of a recipe's Cooking for Engineers / RecipeTables matrix.
 */
export function formatCfeTableMarkdown(recipe: Recipe, targetServings?: number): string {
  const safeServings = targetServings && targetServings > 0 ? targetServings : recipe.servings;
  const table = buildCfeTable(recipe, safeServings);
  const totalMin = recipe.prepMin + recipe.cookMin;

  const lines: string[] = [
    `# ${recipe.title}`,
    '',
    `> ${recipe.description || 'Cooking for Engineers tabular recipe'}`,
    '',
    `- **Serves:** ${safeServings} · **Time:** ${totalMin} min (${recipe.prepMin}m prep, ${recipe.cookMin}m cook)${recipe.cuisine ? ` · **Cuisine:** ${recipe.cuisine}` : ''}`,
  ];

  const prepSteps = table.unlinkedSteps.filter((s) => s.ingredientIds.length === 0);
  const extraSteps = table.unlinkedSteps.filter((s) => s.ingredientIds.length > 0);

  if (prepSteps.length > 0) {
    lines.push('');
    lines.push('## Prep');
    for (const s of prepSteps) {
      lines.push(`- ${s.instruction}`);
    }
  }

  lines.push('');
  lines.push('## Engineer Table');
  lines.push('');

  const headers = ['Ingredient', ...table.stages.map((s, i) => s.label || `Step ${i + 1}`)];
  lines.push(`| ${headers.map(escapeMdCell).join(' | ')} |`);
  lines.push(`| ${headers.map(() => '---').join(' | ')} |`);

  // Track active rowspan step labels so Markdown rows stay readable even without HTML rowspan
  const activeSpanByCol = new Map<number, { remaining: number; label: string }>();

  for (const row of table.rows) {
    const ingLabel = `**${row.scaledQtyDisplay}** ${row.ingredient.name}${row.ingredient.prepNote ? `, _${row.ingredient.prepNote}_` : ''}`;
    const cols: string[] = [escapeMdCell(ingLabel)];

    for (let c = 0; c < table.stages.length; c++) {
      const cell = row.cells[c];
      if (cell) {
        if (cell.kind === 'step') {
          const dur = cell.durationMin ? ` (${cell.durationMin}m)` : '';
          const text = `${cell.instruction ?? ''}${dur}`;
          cols.push(escapeMdCell(text));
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
      lines.push(`- **${s.stageLabel}:** ${s.instruction}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

/**
 * Generates a standalone self-contained RecipeTables-style HTML document with true
 * merged `rowSpan` cells and progressive warm column shading, ready to save or print to PDF.
 */
export function formatCfeTableHtml(recipe: Recipe, targetServings?: number): string {
  const safeServings = targetServings && targetServings > 0 ? targetServings : recipe.servings;
  const table = buildCfeTable(recipe, safeServings);
  const totalMin = recipe.prepMin + recipe.cookMin;
  const totalCols = 1 + table.stages.length;

  const prepSteps = table.unlinkedSteps.filter((s) => s.ingredientIds.length === 0);
  const extraSteps = table.unlinkedSteps.filter((s) => s.ingredientIds.length > 0);

  const prepRowsHtml = prepSteps
    .map(
      (s) =>
        `<tr><td class="cell prep-cell" colspan="${totalCols}"><span class="prep-tag">prep</span><span>${escapeHtml(s.instruction)}</span></td></tr>`
    )
    .join('\n');

  const bodyRowsHtml = table.rows
    .map((row) => {
      const ingCell = `<td class="cell ingredient-cell"><strong>${escapeHtml(row.scaledQtyDisplay)}</strong> ${escapeHtml(row.ingredient.name)}${
        row.ingredient.prepNote ? `<span class="prep-note">, ${escapeHtml(row.ingredient.prepNote)}</span>` : ''
      }</td>`;

      const stageCells = table.stages
        .map((_stage, colIdx) => {
          const cell = row.cells[colIdx];
          if (!cell) return '';
          if (cell.kind === 'step') {
            const pct = Math.min(26, 7 + colIdx * 4);
            const durHtml = cell.durationMin
              ? `<div class="dur">${cell.durationMin} min</div>`
              : '';
            return `<td class="cell step-cell" rowspan="${cell.rowSpan}" colspan="${cell.colSpan}" style="background:color-mix(in srgb, var(--accent) ${pct}%, var(--paper))"><div class="step-text">${escapeHtml(cell.instruction ?? '')}</div>${durHtml}</td>`;
          }
          return `<td class="cell blank-cell" rowspan="${cell.rowSpan}" colspan="${cell.colSpan}"></td>`;
        })
        .join('');

      return `<tr>${ingCell}${stageCells}</tr>`;
    })
    .join('\n');

  const notesHtml =
    extraSteps.length > 0
      ? `<div class="notes"><h2>Notes</h2><ul>${extraSteps
          .map((s) => `<li><strong>${escapeHtml(s.stageLabel)}:</strong> ${escapeHtml(s.instruction)}</li>`)
          .join('')}</ul></div>`
      : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(recipe.title)} — Recipe Table</title>
  <style>
    :root { --bg: #f6f1e9; --paper: #fffdf9; --blank: #f7f3ec; --ink: #1f1b16; --muted: #6c6258; --rule: #dfd6c8; --accent: #b85d38; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 28px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: var(--bg); color: var(--ink); line-height: 1.4; }
    .sheet { max-width: 1080px; margin: 0 auto; }
    header { margin-bottom: 18px; }
    h1 { margin: 0; font-size: 26px; letter-spacing: -0.02em; }
    .desc { margin: 6px 0 0; font-size: 14px; color: var(--muted); max-width: 68ch; }
    .meta { margin-top: 10px; font-size: 12px; color: var(--muted); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    table.recipe-table { width: 100%; border-collapse: collapse; background: var(--paper); border: 1.5px solid var(--rule); border-radius: 12px; overflow: hidden; }
    .cell { border: 1px solid var(--rule); padding: 10px 12px; font-size: 13px; vertical-align: middle; }
    .prep-cell { background: var(--blank); font-size: 12.5px; }
    .prep-tag { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); margin-right: 10px; }
    .ingredient-cell { background: var(--paper); min-width: 190px; max-width: 260px; }
    .ingredient-cell strong { font-weight: 650; }
    .prep-note { color: var(--muted); font-size: 12px; }
    .step-cell { text-align: center; min-width: 145px; }
    .step-text { line-height: 1.45; }
    .dur { display: inline-block; margin-top: 6px; padding: 1px 7px; border-radius: 999px; border: 1px solid var(--rule); background: var(--paper); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: var(--muted); }
    .blank-cell { background: var(--blank); }
    .notes { margin-top: 16px; background: var(--paper); border: 1px solid var(--rule); border-radius: 10px; padding: 14px 18px; font-size: 13px; }
    .notes h2 { margin: 0 0 6px; font-size: 13px; }
    .notes ul { margin: 0; padding-left: 18px; color: var(--muted); }
    @media print { body { background: #fff; padding: 0; } @page { size: landscape; margin: 12mm; } }
  </style>
</head>
<body>
  <div class="sheet">
    <header>
      <h1>${escapeHtml(recipe.title)}</h1>
      ${recipe.description ? `<p class="desc">${escapeHtml(recipe.description)}</p>` : ''}
      <div class="meta">Serves ${safeServings} · ${totalMin} min (${recipe.prepMin}m prep + ${recipe.cookMin}m cook)${recipe.cuisine ? ` · ${escapeHtml(recipe.cuisine)}` : ''}</div>
    </header>
    <table class="recipe-table">
      <tbody>
        ${prepRowsHtml}
        ${bodyRowsHtml}
      </tbody>
    </table>
    ${notesHtml}
  </div>
</body>
</html>`;
}
