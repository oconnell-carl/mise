import type { Recipe } from '../shared/types.js';
import {
  buildCfeTable,
  buildCookalongLayout,
  formatCfeSubtitle,
} from '../shared/cfe.js';

export interface CfePngOptions {
  showConversions?: boolean;
  inkSaver?: boolean;
  storeSummary?: string;
  sourceHostLabel?: string;
}

interface CardPalette {
  canvas: string;
  paper: string;
  ingredient: string;
  quantity: string;
  finalStage: string;
  blank: string;
  ink: string;
  muted: string;
  line: string;
  rule: string;
  pillBg: string;
  pillBorder: string;
}

const CLASSIC_PALETTE: CardPalette = {
  canvas: '#F5F2EB',
  paper: '#FCFBF8',
  ingredient: '#F3EFE3',
  quantity: '#6B3B1E',
  finalStage: '#E7EDE2',
  blank: '#F5F2EB',
  ink: '#1F1A17',
  muted: '#5C534B',
  line: '#342C27',
  rule: '#DDD6C9',
  pillBg: '#F5F2EB',
  pillBorder: '#DDD6C9',
};

const INK_SAVER_PALETTE: CardPalette = {
  canvas: '#FFFFFF',
  paper: '#FFFFFF',
  ingredient: '#FFFFFF',
  quantity: '#111111',
  finalStage: '#FFFFFF',
  blank: '#FAFAFA',
  ink: '#111111',
  muted: '#4A4A4A',
  line: '#222222',
  rule: '#CFCFCF',
  pillBg: '#FFFFFF',
  pillBorder: '#CFCFCF',
};

const SERIF_FAMILY = '"Fraunces", "Iowan Old Style", Georgia, serif';
const SANS_FAMILY = '"Instrument Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const MONO_FAMILY = 'ui-monospace, SFMono-Regular, Menlo, monospace';

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [];
  const words = cleaned.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
    }
    if (ctx.measureText(word).width <= maxWidth) {
      current = word;
      continue;
    }
    let slice = '';
    for (const ch of word) {
      const next = slice + ch;
      if (slice && ctx.measureText(next).width > maxWidth) {
        lines.push(slice);
        slice = ch;
      } else {
        slice = next;
      }
    }
    current = slice;
  }

  if (current) {
    lines.push(current);
  }
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export async function renderCfeCardPngBlob(
  recipe: Recipe,
  targetServings: number,
  options?: CfePngOptions
): Promise<Blob> {
  const showConversions = Boolean(options?.showConversions);
  const inkSaver = Boolean(options?.inkSaver);
  const palette = inkSaver ? INK_SAVER_PALETTE : CLASSIC_PALETTE;
  const table = buildCfeTable(recipe, targetServings);
  const layout = buildCookalongLayout(table);
  const subtitle = formatCfeSubtitle(recipe, targetServings);

  const stageCount = layout.stages.length;
  const outerMargin = inkSaver ? 16 : 24;
  const cardPadX = 28;
  const cardPadTop = 26;
  const cardPadBottom = 22;

  const baseIngColWidth = 240;
  const stageColWidth = stageCount <= 4 ? 190 : stageCount <= 6 ? 168 : 152;
  const tableWidth = Math.max(920, baseIngColWidth + stageCount * stageColWidth);
  const ingColWidth = tableWidth - stageCount * stageColWidth;
  const colWidths = [ingColWidth, ...Array<number>(stageCount).fill(stageColWidth)];
  const colX: number[] = [];
  let runningX = outerMargin + cardPadX;
  for (const w of colWidths) {
    colX.push(runningX);
    runningX += w;
  }

  const cardWidth = tableWidth + cardPadX * 2;
  const canvasWidth = cardWidth + outerMargin * 2;
  const scale = 2;

  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  mctx.font = `600 28px ${SERIF_FAMILY}`;
  const titleLines = wrapLines(mctx, recipe.title, tableWidth);
  const titleHeight = titleLines.length * 34;

  mctx.font = `400 13px ${SANS_FAMILY}`;
  const subtitleLines = wrapLines(mctx, subtitle, tableWidth);
  const subtitleHeight = subtitleLines.length * 19;
  const headerHeight = titleHeight + 6 + subtitleHeight + 16;

  mctx.font = `400 12.5px ${SANS_FAMILY}`;
  const prepRowMeasurements = layout.prepSteps.map((step) => {
    const lines = wrapLines(mctx, step.instruction, tableWidth - 76);
    const height = Math.max(36, lines.length * 18 + 16);
    return { step, lines, height };
  });

  const qtyColWidth = 82;
  const ingCellPadX = 12;
  const ingCellPadY = 10;

  const rowHeights: number[] = layout.rows.map((row) => {
    let spanWidth = 0;
    for (let i = 0; i < row.ingredientColSpan; i++) {
      spanWidth += colWidths[i] ?? stageColWidth;
    }
    const nameWidth = Math.max(80, spanWidth - ingCellPadX * 2 - qtyColWidth - 10);
    const nameText = row.ingredient.prepNote
      ? `${row.ingredient.name}, ${row.ingredient.prepNote}`
      : row.ingredient.name;
    mctx.font = `500 13px ${SANS_FAMILY}`;
    const nameLines = wrapLines(mctx, nameText, nameWidth);
    const nameHeight = nameLines.length * 18;
    const qtyHeight = showConversions && row.convertedQtyDisplay ? 32 : 18;
    return Math.max(44, Math.max(nameHeight, qtyHeight) + ingCellPadY * 2);
  });

  interface MeasuredStep {
    rowIdx: number;
    colIdx: number;
    rowSpan: number;
    colSpan: number;
    isFinalStage: boolean;
    mergeGroupLabel: string | null;
    titleLines: string[];
    bodyLines: string[];
    durationLabel: string | null;
    contentHeight: number;
  }

  const measuredSteps: MeasuredStep[] = [];
  const stepPadX = 12;
  const stepPadY = 14;

  layout.rows.forEach((row, rowIdx) => {
    layout.stages.forEach((stage, colIdx) => {
      const cell = row.stageCells[colIdx];
      if (!cell || cell.kind !== 'step') return;
      let cellWidth = 0;
      for (let dc = 0; dc < cell.colSpan; dc++) {
        cellWidth += colWidths[1 + colIdx + dc] ?? stageColWidth;
      }
      const textWidth = Math.max(70, cellWidth - stepPadX * 2);
      const titleText = cell.stageLabel || stage.label;

      mctx.font = `700 13.5px ${SANS_FAMILY}`;
      const stepTitleLines = wrapLines(mctx, titleText, textWidth);

      mctx.font = `400 12.5px ${SANS_FAMILY}`;
      const bodyLines = wrapLines(mctx, cell.instruction ?? '', textWidth);

      const mergeGroupLabel = cell.mergeGroupLabel ?? null;
      const durationLabel = cell.durationMin ? `${cell.durationMin} min` : null;
      const contentHeight =
        (mergeGroupLabel ? 24 : 0) +
        stepTitleLines.length * 18 +
        (bodyLines.length > 0 ? 6 + bodyLines.length * 18 : 0) +
        (durationLabel ? 10 + 22 : 0);

      const requiredHeight = contentHeight + stepPadY * 2;
      let currentSpanHeight = 0;
      for (let dr = 0; dr < cell.rowSpan; dr++) {
        currentSpanHeight += rowHeights[rowIdx + dr] ?? 44;
      }
      if (requiredHeight > currentSpanHeight && cell.rowSpan > 0) {
        const extraPerRow = Math.ceil((requiredHeight - currentSpanHeight) / cell.rowSpan);
        for (let dr = 0; dr < cell.rowSpan; dr++) {
          rowHeights[rowIdx + dr] = (rowHeights[rowIdx + dr] ?? 44) + extraPerRow;
        }
      }

      measuredSteps.push({
        rowIdx,
        colIdx,
        rowSpan: cell.rowSpan,
        colSpan: cell.colSpan,
        isFinalStage: cell.isFinalStage,
        mergeGroupLabel,
        titleLines: stepTitleLines,
        bodyLines,
        durationLabel,
        contentHeight,
      });
    });
  });

  const prepTotalHeight = prepRowMeasurements.reduce((sum, item) => sum + item.height, 0);
  const gridBodyHeight = rowHeights.reduce((sum, h) => sum + h, 0);
  const tableHeight = prepTotalHeight + gridBodyHeight;

  let notesHeight = 0;
  const noteLines: string[][] = [];
  if (layout.extraSteps.length > 0) {
    mctx.font = `400 12.5px ${SANS_FAMILY}`;
    for (const s of layout.extraSteps) {
      noteLines.push(wrapLines(mctx, `${s.stageLabel}: ${s.instruction}`, tableWidth - 36));
    }
    const totalNoteTextLines = noteLines.reduce((sum, lines) => sum + lines.length, 0);
    notesHeight = 14 + 34 + totalNoteTextLines * 18 + 12;
  }

  const footerLeftParts: string[] = [];
  if (recipe.description) {
    footerLeftParts.push(recipe.description);
  }
  if (options?.sourceHostLabel) {
    footerLeftParts.push(`Source: ${options.sourceHostLabel}`);
  }
  const footerLeftText = footerLeftParts.join(' · ');
  const footerRightText = options?.storeSummary ?? '';
  let footerHeight = 0;
  let footerLeftLines: string[] = [];
  if (footerLeftText || footerRightText) {
    mctx.font = `400 12px ${SANS_FAMILY}`;
    const rightWidth = footerRightText ? mctx.measureText(footerRightText).width + 24 : 0;
    footerLeftLines = footerLeftText
      ? wrapLines(mctx, footerLeftText, Math.max(200, tableWidth - rightWidth))
      : [];
    footerHeight = 14 + Math.max(1, footerLeftLines.length) * 18;
  }

  const cardHeight =
    cardPadTop + headerHeight + tableHeight + notesHeight + footerHeight + cardPadBottom;
  const canvasHeight = cardHeight + outerMargin * 2;

  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(canvasWidth * scale);
  canvas.height = Math.ceil(canvasHeight * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  ctx.scale(scale, scale);
  ctx.textBaseline = 'top';

  ctx.fillStyle = palette.canvas;
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  drawRoundedRect(ctx, outerMargin, outerMargin, cardWidth, cardHeight, 16);
  ctx.fillStyle = palette.paper;
  ctx.fill();
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 1;
  ctx.stroke();

  const tableX = outerMargin + cardPadX;
  let cursorY = outerMargin + cardPadTop;

  ctx.fillStyle = palette.ink;
  ctx.font = `600 28px ${SERIF_FAMILY}`;
  for (const line of titleLines) {
    ctx.fillText(line, tableX, cursorY);
    cursorY += 34;
  }

  cursorY += 6;
  ctx.fillStyle = palette.muted;
  ctx.font = `400 13px ${SANS_FAMILY}`;
  for (const line of subtitleLines) {
    ctx.fillText(line, tableX, cursorY);
    cursorY += 19;
  }
  cursorY += 16;

  const tableTopY = cursorY;

  for (const prep of prepRowMeasurements) {
    ctx.fillStyle = palette.blank;
    ctx.fillRect(tableX, cursorY, tableWidth, prep.height);
    ctx.strokeStyle = palette.line;
    ctx.lineWidth = 1;
    ctx.strokeRect(tableX, cursorY, tableWidth, prep.height);

    ctx.fillStyle = palette.muted;
    ctx.font = `600 10px ${MONO_FAMILY}`;
    ctx.fillText('PREP', tableX + 12, cursorY + 12);

    ctx.fillStyle = palette.ink;
    ctx.font = `400 12.5px ${SANS_FAMILY}`;
    prep.lines.forEach((line, idx) => {
      ctx.fillText(line, tableX + 58, cursorY + 9 + idx * 18);
    });
    cursorY += prep.height;
  }

  const rowY: number[] = [];
  let rowCursorY = cursorY;
  for (const h of rowHeights) {
    rowY.push(rowCursorY);
    rowCursorY += h;
  }

  layout.rows.forEach((row, r) => {
    const y = rowY[r]!;
    const h = rowHeights[r]!;
    let spanWidth = 0;
    for (let i = 0; i < row.ingredientColSpan; i++) {
      spanWidth += colWidths[i] ?? stageColWidth;
    }

    ctx.fillStyle = palette.ingredient;
    ctx.fillRect(tableX, y, spanWidth, h);
    ctx.strokeStyle = palette.line;
    ctx.lineWidth = 1;
    ctx.strokeRect(tableX, y, spanWidth, h);

    const hasConv = showConversions && Boolean(row.convertedQtyDisplay);
    const qtyBlockHeight = hasConv ? 31 : 17;
    const qtyStartY = y + Math.max(ingCellPadY, (h - qtyBlockHeight) / 2);

    ctx.fillStyle = palette.quantity;
    ctx.font = `700 13px ${SANS_FAMILY}`;
    ctx.fillText(row.scaledQtyDisplay, tableX + ingCellPadX, qtyStartY);

    if (hasConv && row.convertedQtyDisplay) {
      ctx.fillStyle = palette.muted;
      ctx.font = `400 11px ${SANS_FAMILY}`;
      ctx.fillText(row.convertedQtyDisplay, tableX + ingCellPadX, qtyStartY + 17);
    }

    const nameX = tableX + ingCellPadX + qtyColWidth + 10;
    const nameWidth = Math.max(80, spanWidth - ingCellPadX * 2 - qtyColWidth - 10);
    const nameText = row.ingredient.prepNote
      ? `${row.ingredient.name}, ${row.ingredient.prepNote}`
      : row.ingredient.name;
    ctx.font = `500 13px ${SANS_FAMILY}`;
    const nameLines = wrapLines(ctx, nameText, nameWidth);
    const nameBlockHeight = nameLines.length * 18;
    const nameStartY = y + Math.max(ingCellPadY, (h - nameBlockHeight) / 2);

    ctx.fillStyle = palette.ink;
    nameLines.forEach((line, idx) => {
      ctx.fillText(line, nameX, nameStartY + idx * 18);
    });

    layout.stages.forEach((_stage, colIdx) => {
      const cell = row.stageCells[colIdx];
      if (!cell || cell.kind !== 'blank') return;
      const bx = colX[1 + colIdx]!;
      let bw = 0;
      for (let dc = 0; dc < cell.colSpan; dc++) {
        bw += colWidths[1 + colIdx + dc] ?? stageColWidth;
      }
      let bh = 0;
      for (let dr = 0; dr < cell.rowSpan; dr++) {
        bh += rowHeights[r + dr] ?? 44;
      }
      ctx.fillStyle = palette.blank;
      ctx.fillRect(bx, y, bw, bh);
      ctx.strokeStyle = palette.line;
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, y, bw, bh);
    });
  });

  for (const step of measuredSteps) {
    const sx = colX[1 + step.colIdx]!;
    const sy = rowY[step.rowIdx]!;
    let sw = 0;
    for (let dc = 0; dc < step.colSpan; dc++) {
      sw += colWidths[1 + step.colIdx + dc] ?? stageColWidth;
    }
    let sh = 0;
    for (let dr = 0; dr < step.rowSpan; dr++) {
      sh += rowHeights[step.rowIdx + dr] ?? 44;
    }

    ctx.fillStyle = step.isFinalStage ? palette.finalStage : palette.paper;
    ctx.fillRect(sx, sy, sw, sh);
    ctx.strokeStyle = palette.line;
    ctx.lineWidth = 1;
    ctx.strokeRect(sx, sy, sw, sh);

    const centerX = sx + sw / 2;
    let textY = sy + Math.max(stepPadY, (sh - step.contentHeight) / 2);

    ctx.textAlign = 'center';
    if (step.mergeGroupLabel) {
      ctx.font = `600 10px ${SANS_FAMILY}`;
      const badgeW = Math.min(sw - 16, ctx.measureText(step.mergeGroupLabel).width + 14);
      const badgeH = 18;
      drawRoundedRect(ctx, centerX - badgeW / 2, textY, badgeW, badgeH, 5);
      ctx.fillStyle = palette.pillBg;
      ctx.fill();
      ctx.strokeStyle = palette.pillBorder;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = palette.muted;
      ctx.fillText(step.mergeGroupLabel, centerX, textY + 4);
      textY += 24;
    }

    ctx.fillStyle = palette.ink;
    ctx.font = `700 13.5px ${SANS_FAMILY}`;
    for (const line of step.titleLines) {
      ctx.fillText(line, centerX, textY);
      textY += 18;
    }

    if (step.bodyLines.length > 0) {
      textY += 6;
      ctx.fillStyle = palette.ink;
      ctx.font = `400 12.5px ${SANS_FAMILY}`;
      for (const line of step.bodyLines) {
        ctx.fillText(line, centerX, textY);
        textY += 18;
      }
    }

    if (step.durationLabel) {
      textY += 10;
      ctx.font = `600 11px ${MONO_FAMILY}`;
      const pillTextWidth = ctx.measureText(step.durationLabel).width;
      const pillW = pillTextWidth + 18;
      const pillH = 22;
      const pillX = centerX - pillW / 2;
      drawRoundedRect(ctx, pillX, textY, pillW, pillH, 11);
      ctx.fillStyle = step.isFinalStage ? palette.paper : palette.pillBg;
      ctx.fill();
      ctx.strokeStyle = palette.pillBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = palette.muted;
      ctx.fillText(step.durationLabel, centerX, textY + 5);
    }

    ctx.textAlign = 'left';
  }

  ctx.strokeStyle = palette.line;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(tableX, tableTopY, tableWidth, tableHeight);

  let afterTableY = tableTopY + tableHeight;

  if (layout.extraSteps.length > 0) {
    afterTableY += 14;
    const boxHeight = notesHeight - 14;
    drawRoundedRect(ctx, tableX, afterTableY, tableWidth, boxHeight, 10);
    ctx.fillStyle = palette.paper;
    ctx.fill();
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 1;
    ctx.stroke();

    let ny = afterTableY + 12;
    ctx.fillStyle = palette.ink;
    ctx.font = `700 12.5px ${SANS_FAMILY}`;
    ctx.fillText('Additional notes & steps', tableX + 14, ny);
    ny += 20;

    ctx.fillStyle = palette.muted;
    ctx.font = `400 12.5px ${SANS_FAMILY}`;
    for (const lines of noteLines) {
      lines.forEach((line, idx) => {
        const prefix = idx === 0 ? '• ' : '  ';
        ctx.fillText(`${prefix}${line}`, tableX + 14, ny);
        ny += 18;
      });
    }
    afterTableY += boxHeight;
  }

  if (footerHeight > 0) {
    afterTableY += 14;
    ctx.fillStyle = palette.muted;
    ctx.font = `400 12px ${SANS_FAMILY}`;
    footerLeftLines.forEach((line, idx) => {
      ctx.fillText(line, tableX, afterTableY + idx * 18);
    });
    if (footerRightText) {
      ctx.textAlign = 'right';
      ctx.font = `600 12px ${SANS_FAMILY}`;
      ctx.fillText(footerRightText, tableX + tableWidth, afterTableY);
      ctx.textAlign = 'left';
    }
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('Failed to encode recipe card PNG'));
      }
    }, 'image/png');
  });
}
