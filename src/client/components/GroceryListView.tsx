import { useMemo, useRef, useState } from 'react';
import { useDismissableLayers } from '../hooks/useDismissableLayers.js';
import { useTransientValue } from '../hooks/useTransientValue.js';
import {
  AlertTriangle,
  Beef,
  Carrot,
  Check,
  ChevronDown,
  ChevronLeft,
  Copy,
  Download,
  Droplets,
  FileSpreadsheet,
  FileText,
  Info,
  Milk,
  Package,
  Printer,
  Share2,
  ShoppingBasket,
  ShoppingCart,
  Snowflake,
  Store,
  Wheat,
} from 'lucide-react';
import {
  AISLE_ORDER,
  type Aisle,
  type MealPlan,
  type ShoppingListItem,
  type ShoppingListSummary,
  type StoreId,
  type StoreInfo,
} from '../../shared/types.js';
import { formatEur } from '../../shared/units.js';
import {
  countUnpricedItems,
  formatDisplayItemPrice,
  formatShoppingListText,
  formatWeekRangeLabel,
  getDisplayItemName,
  getDisplayItemQty,
  getPricingModeLabel,
} from '../../shared/groceryList.js';
import {
  formatShoppingListCsv,
  formatShoppingListHtml,
  formatShoppingListMarkdown,
  slugifyFilename,
} from '../../shared/export.js';
import {
  copyTextToClipboard,
  downloadTextFile,
  openPrintableHtml,
} from '../download.js';
import { CurvedHeader, InkButton } from './ui/index.js';
import { safeExternalUrl } from '../recipeDisplay.js';

const AISLE_ICONS: Record<Aisle, typeof Carrot> = {
  Produce: Carrot,
  'Meat & Fish': Beef,
  'Dairy & Eggs': Milk,
  Bakery: Wheat,
  'Pantry & Tins': Package,
  Frozen: Snowflake,
  'Spices & Oils': Droplets,
  Other: ShoppingBasket,
};

interface ShoppingListItemRowProps {
  item: ShoppingListItem;
  storePacks: boolean;
  onToggleCheck: (itemKey: string, checked: boolean) => void | Promise<void>;
}

function ShoppingListItemRow({ item, storePacks, onToggleCheck }: ShoppingListItemRowProps) {
  const displayName = getDisplayItemName(item);
  const displayQty = getDisplayItemQty(item, storePacks);
  const displayPriceText = formatDisplayItemPrice(item, storePacks);
  const subtitleParts: string[] = [];
  if (item.brand) subtitleParts.push(item.brand);
  if (storePacks && !item.priceMissing) subtitleParts.push(`Need ${item.displayQty}`);
  if (item.sourceRecipes.length > 0) {
    subtitleParts.push(item.sourceRecipes.join(', '));
  }

  return (
    <li>
      <button
        type="button"
        onClick={() => onToggleCheck(item.key, !item.checked)}
        aria-pressed={item.checked}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors duration-150 hover:bg-linen/70 active:bg-stone/60"
      >
        <span
          aria-hidden="true"
          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.75px] transition-colors duration-150 ${
            item.checked
              ? 'border-herb bg-herb text-ivory'
              : 'border-rule bg-ivory text-transparent'
          }`}
        >
          <Check className="h-3 w-3 stroke-[2.75]" />
        </span>

        {safeExternalUrl(item.imageUrl) && (
          <img
            src={safeExternalUrl(item.imageUrl)!}
            alt=""
            referrerPolicy="no-referrer"
            className={`h-9 w-9 shrink-0 rounded-lg border border-rule bg-white object-contain p-0.5 transition-opacity duration-150 ${
              item.checked ? 'opacity-45 grayscale' : ''
            }`}
            loading="lazy"
          />
        )}

        <div className="min-w-0 flex-1">
          <div
            className={`truncate text-sm font-medium leading-snug transition-colors duration-150 ${
              item.checked ? 'text-ash line-through' : 'text-ink'
            }`}
          >
            {displayName}
          </div>
          {subtitleParts.length > 0 && (
            <div className="mt-0.5 truncate text-xs text-ash">{subtitleParts.join(' · ')}</div>
          )}
        </div>

        <div className="flex shrink-0 items-baseline gap-3.5 pl-2">
          <span
            className={`font-mono text-xs tabular-nums whitespace-nowrap ${
              item.checked ? 'text-ash/70' : 'text-umber'
            }`}
          >
            {displayQty}
          </span>
          {item.priceMissing ? (
            <span
              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${
                item.checked
                  ? 'border-rule bg-linen text-ash'
                  : 'border-saffron/40 bg-saffron-soft text-ink'
              }`}
            >
              {displayPriceText}
            </span>
          ) : (
            <span
              className={`min-w-[3.4rem] text-right text-sm font-semibold tabular-nums whitespace-nowrap ${
                item.checked ? 'text-ash' : 'text-ink'
              }`}
            >
              {displayPriceText}
            </span>
          )}
        </div>
      </button>
    </li>
  );
}

interface PricingInfoPanelProps {
  storeName: string;
  storePacks: boolean;
  totalBasketCostEur: number;
  mealProportionalCostEur: number;
  liveItemCount: number;
  pricedItemCount: number;
  unpricedItemCount: number;
  onOpenStores: () => void;
}

function PricingInfoPanel({
  storeName,
  storePacks,
  totalBasketCostEur,
  mealProportionalCostEur,
  liveItemCount,
  pricedItemCount,
  unpricedItemCount,
  onOpenStores,
}: PricingInfoPanelProps) {
  const sourceSummary =
    pricedItemCount === 0
      ? `None of the items on this list have a ${storeName} price yet.`
      : liveItemCount > 0
        ? `${liveItemCount} of ${pricedItemCount} priced items use live-fetched ${storeName} prices; the rest use your local editable catalogue.`
        : `Using your local editable ${storeName} EUR catalogue.`;

  return (
    <div className="rounded-2xl border border-rule bg-ivory p-4 text-xs leading-relaxed text-umber shadow-[var(--shadow-card)]">
      <p className="font-semibold text-ink">
        {storePacks
          ? `Store packs on — ${formatEur(totalBasketCostEur)} basket total`
          : `Store packs off — ${formatEur(mealProportionalCostEur)} meal-portion cost`}
      </p>
      <p className="mt-1">
        <strong className="font-semibold text-ink">Store packs on</strong> counts full supermarket
        packs you buy at the till ({formatEur(totalBasketCostEur)}).{' '}
        <strong className="font-semibold text-ink">Store packs off</strong> shows the exact
        quantities used in this week&apos;s meals and their proportional cost (
        {formatEur(mealProportionalCostEur)}).
      </p>
      <p className="mt-1.5 text-ash">{sourceSummary}</p>
      {unpricedItemCount > 0 && (
        <p className="mt-1.5 font-medium text-ink">
          {unpricedItemCount} {unpricedItemCount === 1 ? 'item is' : 'items are'} currently unpriced
          and excluded from both totals.
        </p>
      )}
      <button
        type="button"
        onClick={onOpenStores}
        className="mt-2.5 inline-flex items-center gap-1 font-medium text-copper underline decoration-copper/40 underline-offset-4 hover:decoration-copper"
      >
        Manage or refresh store prices
      </button>
    </div>
  );
}

interface UnpricedItemsBannerProps {
  unpricedItemCount: number;
  storeName: string;
  activeTotalEur: number;
  onOpenStores: () => void;
}

function UnpricedItemsBanner({
  unpricedItemCount,
  storeName,
  activeTotalEur,
  onOpenStores,
}: UnpricedItemsBannerProps) {
  return (
    <div
      role="status"
      className="flex flex-col gap-2.5 rounded-2xl border border-saffron/35 bg-saffron-soft px-4 py-3 text-xs text-ink shadow-[var(--shadow-card)] sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.75] text-saffron" />
        <span>
          <strong className="font-semibold">
            {unpricedItemCount} {unpricedItemCount === 1 ? 'item has' : 'items have'} no {storeName}{' '}
            price yet.
          </strong>{' '}
          The {formatEur(activeTotalEur)} total excludes unpriced items.
        </span>
      </div>
      <button
        type="button"
        onClick={onOpenStores}
        className="self-start whitespace-nowrap font-semibold text-copper underline decoration-copper/40 underline-offset-4 hover:decoration-copper sm:self-center"
      >
        Add store prices
      </button>
    </div>
  );
}

interface GroceryListViewProps {
  shopList: ShoppingListSummary;
  stores: StoreInfo[];
  selectedStore: StoreInfo | null;
  selectedWeek: string;
  currentWeek: string;
  plans: MealPlan[];
  onBackToPlan: () => void;
  onOpenStores: () => void;
  onSelectStore: (storeId: StoreId) => void | Promise<void>;
  onSelectWeek: (weekStart: string) => void;
  onToggleCheck: (itemKey: string, checked: boolean) => void | Promise<void>;
}

export function GroceryListView({
  shopList,
  stores,
  selectedStore,
  selectedWeek,
  currentWeek,
  plans,
  onBackToPlan,
  onOpenStores,
  onSelectStore,
  onSelectWeek,
  onToggleCheck,
}: GroceryListViewProps) {
  const [storePacks, setStorePacks] = useState(true);
  const [showPricingInfo, setShowPricingInfo] = useState(false);
  const [showStoreMenu, setShowStoreMenu] = useState(false);
  const [showWeekMenu, setShowWeekMenu] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [copied, triggerCopied] = useTransientValue(false, 2200);
  const [exportNotice, flashExportNotice] = useTransientValue<string | null>(null, 2400);
  const [copyError, setCopyError] = useState<string | null>(null);

  const storeMenuRef = useRef<HTMLDivElement | null>(null);
  const weekMenuRef = useRef<HTMLDivElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  const dismissLayers = useMemo(
    () => [
      { ref: storeMenuRef, open: showStoreMenu, onDismiss: () => setShowStoreMenu(false) },
      { ref: weekMenuRef, open: showWeekMenu, onDismiss: () => setShowWeekMenu(false) },
      { ref: exportMenuRef, open: showExportMenu, onDismiss: () => setShowExportMenu(false) },
    ],
    [showStoreMenu, showWeekMenu, showExportMenu]
  );
  useDismissableLayers(dismissLayers);

  const availableWeeks = useMemo(() => {
    const set = new Set<string>([currentWeek, selectedWeek, ...plans.map((p) => p.weekStart)]);
    return Array.from(set)
      .filter(Boolean)
      .sort((a, b) => b.localeCompare(a));
  }, [currentWeek, selectedWeek, plans]);

  const activeTotalEur = storePacks
    ? shopList.totalBasketCostEur
    : shopList.mealProportionalCostEur;
  const pricingModeLabel = useMemo(
    () => getPricingModeLabel(shopList.items),
    [shopList.items]
  );
  const unpricedItemCount = useMemo(() => countUnpricedItems(shopList), [shopList]);
  const liveItemCount = useMemo(
    () => shopList.items.filter((i) => !i.priceMissing && i.priceSource === 'live').length,
    [shopList.items]
  );
  const pricedItemCount = shopList.totalCount - unpricedItemCount;
  const storeName = selectedStore?.name ?? shopList.storeId;
  const allChecked = shopList.totalCount > 0 && shopList.checkedCount === shopList.totalCount;

  const copyPlainText = async () => {
    const text = formatShoppingListText(shopList, storeName, storePacks);
    setCopyError(null);
    try {
      await copyTextToClipboard(text);
      triggerCopied(true);
    } catch {
      setCopyError('Could not copy to clipboard in this browser.');
    }
  };

  const exportBaseName = `grocery-list-${slugifyFilename(storeName)}-${shopList.weekStart}`;

  const handleExportMarkdown = () => {
    setShowExportMenu(false);
    const md = formatShoppingListMarkdown(shopList, storeName, storePacks);
    downloadTextFile(`${exportBaseName}.md`, md, 'text/markdown;charset=utf-8');
    flashExportNotice('Exported grocery list as Markdown (.md)');
  };

  const handleExportCsv = () => {
    setShowExportMenu(false);
    const csv = formatShoppingListCsv(shopList, storeName, storePacks);
    downloadTextFile(`${exportBaseName}.csv`, csv, 'text/csv;charset=utf-8');
    flashExportNotice('Exported grocery list as CSV (.csv)');
  };

  const handleExportPrint = () => {
    setShowExportMenu(false);
    const html = formatShoppingListHtml(shopList, storeName, storePacks);
    openPrintableHtml(html, `${exportBaseName}.html`);
  };

  const handleShare = async () => {
    const text = formatShoppingListText(shopList, storeName, storePacks);
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `Grocery list — ${storeName}`,
          text,
        });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    await copyPlainText();
  };

  return (
    <div className="space-y-5 pb-20 sm:pb-16">
      <CurvedHeader>
        <div className="mx-auto max-w-2xl">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onBackToPlan}
              aria-label="Back to meal plan"
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-ivory/10 text-ivory transition-colors duration-150 hover:bg-ivory/20 active:scale-95"
            >
              <ChevronLeft className="h-5 w-5 stroke-[1.75]" />
            </button>

            <div className="relative" ref={storeMenuRef}>
              <button
                type="button"
                onClick={() => {
                  setShowStoreMenu((v) => !v);
                  setShowWeekMenu(false);
                }}
                aria-haspopup="listbox"
                aria-expanded={showStoreMenu}
                className="inline-flex items-center gap-2 rounded-xl bg-ivory px-3.5 py-2 text-xs font-semibold text-ink shadow-[var(--shadow-card)] transition-colors duration-150 hover:bg-linen active:scale-[0.98]"
              >
                <ShoppingCart className="h-3.5 w-3.5 stroke-[1.75] text-copper" />
                <span>{storeName}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-ash transition-transform duration-150 ${
                    showStoreMenu ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {showStoreMenu && (
                <div
                  role="listbox"
                  aria-label="Choose Irish supermarket"
                  className="absolute right-0 z-30 mt-2 w-56 overflow-hidden rounded-2xl border border-rule bg-ivory py-1.5 text-ink shadow-[var(--shadow-floating)]"
                >
                  <div className="px-3.5 py-1.5 text-xs font-medium text-ash">
                    Switch supermarket
                  </div>
                  {stores.map((store) => {
                    const active = store.id === shopList.storeId;
                    return (
                      <button
                        key={store.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => {
                          setShowStoreMenu(false);
                          if (!active) void onSelectStore(store.id);
                        }}
                        className={`flex w-full items-center justify-between px-3.5 py-2.5 text-left text-sm transition-colors duration-150 hover:bg-linen ${
                          active ? 'font-semibold text-ink' : 'font-normal text-umber'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <Store className="h-3.5 w-3.5 stroke-[1.5] text-ash" />
                          {store.name}
                        </span>
                        {active && <Check className="h-4 w-4 stroke-[2] text-copper" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="mt-5 flex items-end justify-between gap-4">
            <h1 className="font-display text-3xl font-medium leading-none tracking-tight text-ivory sm:text-4xl">
              Grocery list
            </h1>
            <div className="text-right">
              <div className="text-xs font-medium tabular-nums text-ivory/70">
                {shopList.totalCount} {shopList.totalCount === 1 ? 'item' : 'items'}
              </div>
              <div className="mt-1 font-display text-3xl font-medium leading-none tracking-tight text-ivory tabular-nums sm:text-4xl">
                {formatEur(activeTotalEur)}
              </div>
              {unpricedItemCount > 0 && (
                <div className="mt-1 text-xs font-medium text-copper-light">
                  Excludes {unpricedItemCount} unpriced
                </div>
              )}
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-ivory/12 pt-4">
            <div className="relative" ref={weekMenuRef}>
              <button
                type="button"
                onClick={() => {
                  setShowWeekMenu((v) => !v);
                  setShowStoreMenu(false);
                }}
                aria-haspopup="listbox"
                aria-expanded={showWeekMenu}
                className="inline-flex items-center gap-1.5 rounded-xl bg-ivory/10 px-3.5 py-2 text-xs font-medium text-ivory transition-colors duration-150 hover:bg-ivory/18"
              >
                <span>{formatWeekRangeLabel(selectedWeek, currentWeek)}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-ivory/75 transition-transform duration-150 ${
                    showWeekMenu ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {showWeekMenu && (
                <div
                  role="listbox"
                  aria-label="Select week"
                  className="absolute left-0 z-30 mt-2 w-60 overflow-hidden rounded-2xl border border-rule bg-ivory py-1.5 text-ink shadow-[var(--shadow-floating)]"
                >
                  <div className="px-3.5 py-1.5 text-xs font-medium text-ash">
                    Meal plan week
                  </div>
                  {availableWeeks.map((week) => {
                    const active = week === selectedWeek;
                    return (
                      <button
                        key={week}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => {
                          setShowWeekMenu(false);
                          onSelectWeek(week);
                        }}
                        className={`flex w-full items-center justify-between px-3.5 py-2.5 text-left text-sm transition-colors duration-150 hover:bg-linen ${
                          active ? 'font-semibold text-ink' : 'font-normal text-umber'
                        }`}
                      >
                        <span>{formatWeekRangeLabel(week, currentWeek)}</span>
                        {active && <Check className="h-4 w-4 stroke-[2] text-copper" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <span className="text-xs font-medium text-ivory/80">Store packs</span>
              <button
                type="button"
                role="switch"
                aria-checked={storePacks}
                aria-label="Store packs pricing"
                onClick={() => setStorePacks((v) => !v)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-150 ${
                  storePacks ? 'bg-copper' : 'bg-ivory/25'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 rounded-full bg-ivory shadow-[var(--shadow-card)] transition-transform duration-150 ${
                    storePacks ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </div>
        </div>
      </CurvedHeader>

      <div className="mx-auto max-w-2xl space-y-5">
        <div className="flex items-center justify-between gap-3 px-0.5">
          <button
            type="button"
            onClick={() => setShowPricingInfo((v) => !v)}
            aria-expanded={showPricingInfo}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-ink transition-opacity duration-150 hover:opacity-80"
          >
            <Info className="h-4 w-4 stroke-[1.5] text-ash" />
            <span className="underline decoration-rule underline-offset-4">
              How we price this
            </span>
          </button>

          <span className="text-xs font-medium text-ash">{pricingModeLabel}</span>
        </div>

        {showPricingInfo && (
          <PricingInfoPanel
            storeName={storeName}
            storePacks={storePacks}
            totalBasketCostEur={shopList.totalBasketCostEur}
            mealProportionalCostEur={shopList.mealProportionalCostEur}
            liveItemCount={liveItemCount}
            pricedItemCount={pricedItemCount}
            unpricedItemCount={unpricedItemCount}
            onOpenStores={onOpenStores}
          />
        )}

        {unpricedItemCount > 0 && (
          <UnpricedItemsBanner
            unpricedItemCount={unpricedItemCount}
            storeName={storeName}
            activeTotalEur={activeTotalEur}
            onOpenStores={onOpenStores}
          />
        )}

        {copyError && (
          <div className="rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger">
            {copyError}
          </div>
        )}

        {exportNotice && (
          <div className="rounded-xl border border-herb/25 bg-herb-soft px-3.5 py-2.5 text-xs font-medium text-herb">
            {exportNotice}
          </div>
        )}

        {shopList.items.length === 0 ? (
          <div className="rounded-2xl border border-rule bg-ivory p-8 text-center shadow-[var(--shadow-card)]">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-rule bg-linen text-umber">
              <ShoppingBasket className="h-5 w-5 stroke-[1.5]" />
            </div>
            <h2 className="mt-3 font-display text-xl font-medium text-ink">
              No groceries for this week
            </h2>
            <p className="mt-1 text-xs text-umber">
              Generate a weekly meal plan first and mise will build your aisle-grouped {storeName}{' '}
              list automatically.
            </p>
            <InkButton size="sm" onClick={onBackToPlan} className="mt-4">
              Go to meal plan
            </InkButton>
          </div>
        ) : (
          <div className="space-y-5">
            {AISLE_ORDER.map((aisle) => {
              const items = shopList.byAisle[aisle] ?? [];
              if (items.length === 0) return null;
              const checkedInAisle = items.filter((i) => i.checked).length;
              const AisleIcon = AISLE_ICONS[aisle];

              return (
                <section key={aisle} aria-label={aisle}>
                  <div className="mb-2 flex items-center justify-between px-1">
                    <h2 className="flex items-center gap-2 font-display text-lg font-medium text-ink">
                      <AisleIcon className="h-4 w-4 stroke-[1.5] text-ash" aria-hidden="true" />
                      <span>{aisle}</span>
                    </h2>
                    <span className="font-mono text-xs text-ash tabular-nums">
                      {checkedInAisle}/{items.length}
                    </span>
                  </div>

                  <div className="overflow-hidden rounded-2xl border border-rule bg-ivory shadow-[var(--shadow-card)]">
                    <ul className="divide-y divide-rule/80">
                      {items.map((item) => (
                        <ShoppingListItemRow
                          key={item.key}
                          item={item}
                          storePacks={storePacks}
                          onToggleCheck={onToggleCheck}
                        />
                      ))}
                    </ul>
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>

      {shopList.items.length > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[76px] z-20 px-4 sm:bottom-5">
          <div className="pointer-events-auto mx-auto flex max-w-xl items-center gap-2.5">
            <button
              type="button"
              onClick={handleShare}
              aria-label="Share grocery list"
              title="Share grocery list"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-rule bg-ivory text-ink shadow-[var(--shadow-floating)] transition-[background-color,transform] duration-150 hover:bg-stone active:scale-95"
            >
              <Share2 className="h-4 w-4 stroke-[1.75]" />
            </button>

            <div className="relative" ref={exportMenuRef}>
              <button
                type="button"
                onClick={() => setShowExportMenu((v) => !v)}
                aria-label="Export grocery list"
                aria-haspopup="menu"
                aria-expanded={showExportMenu}
                title="Export grocery list"
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-rule bg-ivory text-ink shadow-[var(--shadow-floating)] transition-[background-color,transform] duration-150 hover:bg-stone active:scale-95"
              >
                <Download className="h-4 w-4 stroke-[1.75]" />
              </button>

              {showExportMenu && (
                <div
                  role="menu"
                  aria-label="Export grocery list format"
                  className="absolute bottom-14 left-0 z-30 w-52 overflow-hidden rounded-2xl border border-rule bg-ivory py-1.5 text-ink shadow-[var(--shadow-floating)]"
                >
                  <div className="px-3.5 py-1.5 text-[11px] font-medium text-ash">
                    Export grocery list
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleExportMarkdown}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-ink transition-colors hover:bg-linen"
                  >
                    <FileText className="h-3.5 w-3.5 stroke-[1.75] text-copper" />
                    <span>Download Markdown (.md)</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleExportCsv}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-ink transition-colors hover:bg-linen"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 stroke-[1.75] text-umber" />
                    <span>Download CSV (.csv)</span>
                  </button>
                  <div className="my-1 border-t border-rule" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleExportPrint}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-ink transition-colors hover:bg-linen"
                  >
                    <Printer className="h-3.5 w-3.5 stroke-[1.75] text-umber" />
                    <span>Print / Save as PDF</span>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={copyPlainText}
              className="flex h-12 flex-1 items-center justify-center gap-2.5 rounded-xl bg-copper px-5 text-sm font-semibold text-ivory shadow-[var(--shadow-floating)] transition-[background-color,transform] duration-150 hover:bg-copper-hover active:scale-[0.98]"
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4 stroke-[2.25]" />
                  <span>Copied to clipboard</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4 stroke-[1.75]" />
                  <span>Copy grocery list</span>
                </>
              )}
              <span
                className={`ml-0.5 rounded-md px-2 py-0.5 font-mono text-xs font-medium tabular-nums ${
                  allChecked
                    ? 'bg-herb text-ivory'
                    : 'bg-ivory/15 text-ivory'
                }`}
              >
                {shopList.checkedCount}/{shopList.totalCount}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
