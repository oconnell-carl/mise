import {
  AISLE_ORDER,
  type Aisle,
  type ShoppingListItem,
  type ShoppingListSummary,
} from './types.js';
import { formatEur } from './units.js';

export const AISLE_EMOJI: Record<Aisle, string> = {
  Produce: '🥦',
  Bakery: '🥖',
  'Meat & Fish': '🥩',
  'Dairy & Eggs': '🥛',
  'Pantry & Tins': '🥫',
  'Spices & Oils': '🧂',
  Frozen: '❄️',
  Other: '🧺',
};

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function parseIsoDateUtc(isoDate: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const d = new Date(Date.UTC(year, month, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return d;
}

export function formatWeekRangeLabel(weekStart: string, currentWeek: string): string {
  const start = parseIsoDateUtc(weekStart);
  if (!start) return weekStart;

  const end = new Date(start.getTime() + 6 * 24 * 60 * 60 * 1000);
  const startMonth = SHORT_MONTHS[start.getUTCMonth()];
  const endMonth = SHORT_MONTHS[end.getUTCMonth()];
  const startDay = start.getUTCDate();
  const endDay = end.getUTCDate();

  const range =
    startMonth === endMonth
      ? `${startMonth} ${startDay} – ${endDay}`
      : `${startMonth} ${startDay} – ${endMonth} ${endDay}`;

  return weekStart === currentWeek ? `This week · ${range}` : range;
}

export function getPricingModeLabel(items: ShoppingListItem[]): string {
  if (items.length === 0) return 'Everyday prices';
  let liveCount = 0;
  let unpricedCount = 0;
  for (const item of items) {
    if (item.priceMissing) {
      unpricedCount += 1;
    } else if (item.priceSource === 'live') {
      liveCount += 1;
    }
  }
  const pricedCount = items.length - unpricedCount;
  if (pricedCount === 0) return 'Prices missing';
  const baseLabel =
    liveCount === pricedCount
      ? 'Live prices'
      : liveCount > 0
        ? 'Live & everyday prices'
        : 'Everyday prices';
  return unpricedCount > 0 ? `${baseLabel} · ${unpricedCount} unpriced` : baseLabel;
}

export function formatPackCount(packsNeeded: number): string {
  return packsNeeded === 1 ? '1 pack' : `${packsNeeded} packs`;
}

export function getDisplayItemName(item: ShoppingListItem): string {
  return !item.priceMissing && item.productName && item.priceSource === 'live'
    ? item.productName
    : item.name;
}

export function getDisplayItemPrice(item: ShoppingListItem, storePacks: boolean): number {
  return storePacks ? item.estimatedCostEur : item.proportionalCostEur;
}

export function formatDisplayItemPrice(item: ShoppingListItem, storePacks: boolean): string {
  if (item.priceMissing) return 'Unpriced';
  return formatEur(getDisplayItemPrice(item, storePacks));
}

export function getDisplayItemQty(item: ShoppingListItem, storePacks: boolean): string {
  if (item.priceMissing) return item.displayQty;
  return storePacks ? formatPackCount(item.packsNeeded) : item.displayQty;
}

export function countUnpricedItems(summary: ShoppingListSummary): number {
  return summary.items.filter((item) => item.priceMissing).length;
}

export function formatShoppingListText(
  summary: ShoppingListSummary,
  storeName: string,
  storePacks: boolean
): string {
  const totalEur = storePacks ? summary.totalBasketCostEur : summary.mealProportionalCostEur;
  const pricingLabel = storePacks ? 'Store packs' : 'Meal portions';
  const unpricedCount = countUnpricedItems(summary);
  const unpricedHeaderSuffix = unpricedCount > 0 ? ` · excludes ${unpricedCount} unpriced` : '';
  const lines: string[] = [
    `Grocery list — ${storeName} (${formatEur(totalEur)} · ${pricingLabel}${unpricedHeaderSuffix})`,
    `Week of ${summary.weekStart} · ${summary.checkedCount}/${summary.totalCount} in trolley`,
  ];

  if (unpricedCount > 0) {
    const noun = unpricedCount === 1 ? 'item has' : 'items have';
    const verb = unpricedCount === 1 ? 'is' : 'are';
    lines.push(
      `Note: ${unpricedCount} ${noun} no ${storeName} price yet and ${verb} excluded from the total.`
    );
  }

  for (const aisle of AISLE_ORDER) {
    const aisleItems = summary.byAisle[aisle] ?? [];
    if (aisleItems.length === 0) continue;

    lines.push('');
    lines.push(`${AISLE_EMOJI[aisle]} ${aisle}`);
    for (const item of aisleItems) {
      const box = item.checked ? '[x]' : '[ ]';
      const name = getDisplayItemName(item);
      const qty = getDisplayItemQty(item, storePacks);
      const price = formatDisplayItemPrice(item, storePacks);
      lines.push(`${box} ${name} — ${qty} (${price})`);
    }
  }

  return lines.join('\n');
}
