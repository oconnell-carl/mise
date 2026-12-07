import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Copy,
  Info,
  Share2,
  ShoppingBasket,
  ShoppingCart,
  Store,
} from 'lucide-react';
import {
  AISLE_ORDER,
  type MealPlan,
  type ShoppingListSummary,
  type StoreId,
  type StoreInfo,
} from '../../shared/types.js';
import { formatEur } from '../../shared/units.js';
import {
  AISLE_EMOJI,
  formatShoppingListText,
  formatWeekRangeLabel,
  getDisplayItemName,
  getDisplayItemPrice,
  getDisplayItemQty,
  getPricingModeLabel,
} from '../../shared/groceryList.js';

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
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  const storeMenuRef = useRef<HTMLDivElement | null>(null);
  const weekMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (storeMenuRef.current && !storeMenuRef.current.contains(target)) {
        setShowStoreMenu(false);
      }
      if (weekMenuRef.current && !weekMenuRef.current.contains(target)) {
        setShowWeekMenu(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowStoreMenu(false);
        setShowWeekMenu(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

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
  const liveItemCount = useMemo(
    () => shopList.items.filter((i) => i.priceSource === 'live').length,
    [shopList.items]
  );
  const storeName = selectedStore?.name ?? shopList.storeId;
  const allChecked = shopList.totalCount > 0 && shopList.checkedCount === shopList.totalCount;

  const copyPlainText = async () => {
    const text = formatShoppingListText(shopList, storeName, storePacks);
    setCopyError(null);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(textarea);
        if (!ok) throw new Error('Clipboard unavailable');
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopyError('Could not copy to clipboard in this browser.');
    }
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
    <div className="mx-auto w-full max-w-2xl pb-32 sm:pb-28">
      {/* Curved Deep Forest Green Header */}
      <section className="relative rounded-b-[28px] bg-[#14301E] px-4 pt-4 pb-5 text-white shadow-[0_8px_24px_rgba(20,48,30,0.16)] sm:mt-4 sm:rounded-[28px] sm:px-6 sm:pt-5 sm:pb-6">
        {/* Top Row: Back button + White Store Badge Pill */}
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBackToPlan}
            aria-label="Back to meal plan"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/12 text-white transition hover:bg-white/20 active:scale-95"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>

          {/* Store Switcher Pill */}
          <div className="relative" ref={storeMenuRef}>
            <button
              type="button"
              onClick={() => {
                setShowStoreMenu((v) => !v);
                setShowWeekMenu(false);
              }}
              aria-haspopup="listbox"
              aria-expanded={showStoreMenu}
              className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-bold text-[#14301E] shadow-sm transition hover:bg-[#F7F5F0] active:scale-[0.98]"
            >
              <ShoppingCart className="h-4 w-4 text-[#14301E]" />
              <span>{storeName}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-[#14301E]/60 transition-transform ${
                  showStoreMenu ? 'rotate-180' : ''
                }`}
              />
            </button>

            {showStoreMenu && (
              <div
                role="listbox"
                aria-label="Choose Irish supermarket"
                className="absolute right-0 z-30 mt-2 w-56 overflow-hidden rounded-2xl bg-white py-1.5 text-[#14301E] shadow-xl ring-1 ring-black/10"
              >
                <div className="px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#7A7E79]">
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
                      className={`flex w-full items-center justify-between px-3.5 py-2.5 text-left text-sm transition hover:bg-[#F7F5F0] ${
                        active ? 'font-bold text-[#14301E]' : 'font-medium text-[#344038]'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <Store className="h-3.5 w-3.5 text-[#5C6B61]" />
                        {store.name}
                      </span>
                      {active && <Check className="h-4 w-4 text-[#14301E]" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Main Row: Grocery list heading + item count & bold EUR total */}
        <div className="mt-5 flex items-end justify-between gap-4">
          <h1 className="text-[28px] font-bold leading-none tracking-tight text-white sm:text-[32px]">
            Grocery list
          </h1>
          <div className="text-right">
            <div className="text-xs font-medium text-white/65 tabular-nums">
              {shopList.totalCount} {shopList.totalCount === 1 ? 'item' : 'items'}
            </div>
            <div className="mt-0.5 text-[28px] font-bold leading-none tracking-tight text-white tabular-nums sm:text-[32px]">
              {formatEur(activeTotalEur)}
            </div>
          </div>
        </div>

        {/* Controls Row: Week selector pill + Store packs toggle */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          {/* Week Selector Pill */}
          <div className="relative" ref={weekMenuRef}>
            <button
              type="button"
              onClick={() => {
                setShowWeekMenu((v) => !v);
                setShowStoreMenu(false);
              }}
              aria-haspopup="listbox"
              aria-expanded={showWeekMenu}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3.5 py-2 text-[13px] font-medium text-white transition hover:bg-white/18"
            >
              <span>{formatWeekRangeLabel(selectedWeek, currentWeek)}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-white/75 transition-transform ${
                  showWeekMenu ? 'rotate-180' : ''
                }`}
              />
            </button>

            {showWeekMenu && (
              <div
                role="listbox"
                aria-label="Select week"
                className="absolute left-0 z-30 mt-2 w-60 overflow-hidden rounded-2xl bg-white py-1.5 text-[#14301E] shadow-xl ring-1 ring-black/10"
              >
                <div className="px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#7A7E79]">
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
                      className={`flex w-full items-center justify-between px-3.5 py-2.5 text-left text-sm transition hover:bg-[#F7F5F0] ${
                        active ? 'font-bold text-[#14301E]' : 'font-medium text-[#344038]'
                      }`}
                    >
                      <span>{formatWeekRangeLabel(week, currentWeek)}</span>
                      {active && <Check className="h-4 w-4 text-[#14301E]" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Store Packs Toggle Switch */}
          <div className="flex items-center gap-2.5">
            <span className="text-[13px] font-medium text-white/80">Store packs</span>
            <button
              type="button"
              role="switch"
              aria-checked={storePacks}
              aria-label="Store packs pricing"
              onClick={() => setStorePacks((v) => !v)}
              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4F24B] ${
                storePacks ? 'bg-[#D4F24B]' : 'bg-white/22'
              }`}
            >
              <span
                className={`inline-block h-6 w-6 rounded-full bg-white shadow-sm transition-transform ${
                  storePacks ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </section>

      {/* Main Cream Content Area */}
      <div className="px-4 pt-4 sm:px-0">
        {/* Pricing Info Row */}
        <div className="flex items-center justify-between gap-3 px-0.5">
          <button
            type="button"
            onClick={() => setShowPricingInfo((v) => !v)}
            aria-expanded={showPricingInfo}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#14301E] transition hover:opacity-80"
          >
            <Info className="h-4 w-4 text-[#55635A]" />
            <span className="underline decoration-[#14301E]/35 underline-offset-4">
              How we price this
            </span>
          </button>

          <span className="text-[13px] font-medium text-[#7A7E79]">{pricingModeLabel}</span>
        </div>

        {/* Expandable Pricing Explanation */}
        {showPricingInfo && (
          <div className="mt-3 rounded-2xl bg-white p-4 text-xs leading-relaxed text-[#46524A] shadow-[0_1px_2px_rgba(20,48,30,0.05)] ring-1 ring-[#EAE6DD]">
            <p className="font-semibold text-[#14301E]">
              {storePacks
                ? `Store packs ON — ${formatEur(shopList.totalBasketCostEur)} basket total`
                : `Store packs OFF — ${formatEur(shopList.mealProportionalCostEur)} meal-portion cost`}
            </p>
            <p className="mt-1">
              <strong>Store packs ON</strong> counts full supermarket packs you buy at the till (
              {formatEur(shopList.totalBasketCostEur)}). <strong>Store packs OFF</strong> shows the
              exact quantities used in this week&apos;s meals and their proportional cost (
              {formatEur(shopList.mealProportionalCostEur)}).
            </p>
            <p className="mt-1.5 text-[#68736C]">
              {liveItemCount > 0
                ? `${liveItemCount} of ${shopList.totalCount} items use live-fetched ${storeName} prices; the rest use your local editable catalogue.`
                : `Using your local editable ${storeName} EUR catalogue.`}
            </p>
            <button
              type="button"
              onClick={onOpenStores}
              className="mt-2.5 inline-flex items-center gap-1 font-semibold text-[#14301E] underline decoration-[#14301E]/40 underline-offset-4 hover:opacity-80"
            >
              Manage or refresh store prices →
            </button>
          </div>
        )}

        {copyError && (
          <div className="mt-3 rounded-xl bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 ring-1 ring-red-200">
            {copyError}
          </div>
        )}

        {/* Empty State */}
        {shopList.items.length === 0 ? (
          <div className="mt-6 rounded-2xl bg-white p-8 text-center shadow-[0_1px_3px_rgba(20,48,30,0.05)] ring-1 ring-[#EAE6DD]">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#F2EFE8] text-[#14301E]">
              <ShoppingBasket className="h-6 w-6" />
            </div>
            <h2 className="mt-3 text-base font-bold text-[#14301E]">No groceries for this week</h2>
            <p className="mt-1 text-xs text-[#6B706B]">
              Generate a weekly meal plan first and mise will build your aisle-grouped {storeName}{' '}
              list automatically.
            </p>
            <button
              type="button"
              onClick={onBackToPlan}
              className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#14301E] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-[#1c422a]"
            >
              Go to Meal Plan
            </button>
          </div>
        ) : (
          /* Aisle-Grouped White Cards */
          <div className="mt-5 space-y-5">
            {AISLE_ORDER.map((aisle) => {
              const items = shopList.byAisle[aisle] ?? [];
              if (items.length === 0) return null;
              const checkedInAisle = items.filter((i) => i.checked).length;

              return (
                <section key={aisle} aria-label={aisle}>
                  <div className="mb-2 flex items-center justify-between px-1">
                    <h2 className="flex items-center gap-2 text-[15px] font-bold text-[#14301E]">
                      <span aria-hidden="true" className="text-base leading-none">
                        {AISLE_EMOJI[aisle]}
                      </span>
                      <span>{aisle}</span>
                    </h2>
                    <span className="text-[13px] font-medium text-[#7A7E79] tabular-nums">
                      {checkedInAisle}/{items.length}
                    </span>
                  </div>

                  <div className="overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(20,48,30,0.05)] ring-1 ring-[#EAE6DD]">
                    <ul className="divide-y divide-[#F0EDE6]">
                      {items.map((item) => {
                        const displayName = getDisplayItemName(item);
                        const displayQty = getDisplayItemQty(item, storePacks);
                        const displayPrice = getDisplayItemPrice(item, storePacks);
                        const subtitleParts: string[] = [];
                        if (item.brand) subtitleParts.push(item.brand);
                        if (storePacks) subtitleParts.push(`Need ${item.displayQty}`);
                        if (item.sourceRecipes.length > 0) {
                          subtitleParts.push(item.sourceRecipes.join(', '));
                        }

                        return (
                          <li key={item.key}>
                            <button
                              type="button"
                              onClick={() => onToggleCheck(item.key, !item.checked)}
                              aria-pressed={item.checked}
                              className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-[#FAF9F5] active:bg-[#F4F1EA]"
                            >
                              {/* Circular Radio-Style Checkbox */}
                              <span
                                aria-hidden="true"
                                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-[1.75px] transition-all ${
                                  item.checked
                                    ? 'border-[#14301E] bg-[#14301E] text-[#D4F24B] scale-100'
                                    : 'border-[#D5D1C8] bg-white text-transparent'
                                }`}
                              >
                                <Check className="h-3.5 w-3.5 stroke-[3]" />
                              </span>

                              {/* Optional Crisp Product Thumbnail */}
                              {item.imageUrl && (
                                <img
                                  src={item.imageUrl}
                                  alt=""
                                  className={`h-9 w-9 shrink-0 rounded-lg bg-[#F7F5F0] object-contain p-0.5 ring-1 ring-black/5 transition ${
                                    item.checked ? 'opacity-45 grayscale' : ''
                                  }`}
                                  loading="lazy"
                                />
                              )}

                              {/* Name & Subtle Meal Subtitle */}
                              <div className="min-w-0 flex-1">
                                <div
                                  className={`truncate text-[15px] font-medium leading-snug transition ${
                                    item.checked
                                      ? 'text-[#9A9E99] line-through'
                                      : 'text-[#14251B]'
                                  }`}
                                >
                                  {displayName}
                                </div>
                                {subtitleParts.length > 0 && (
                                  <div className="mt-0.5 truncate text-[11px] text-[#838782]">
                                    {subtitleParts.join(' · ')}
                                  </div>
                                )}
                              </div>

                              {/* Right-aligned Muted Quantity & Bold EUR Price */}
                              <div className="flex shrink-0 items-baseline gap-3.5 pl-2">
                                <span
                                  className={`text-[13px] tabular-nums whitespace-nowrap ${
                                    item.checked ? 'text-[#B2B5B0]' : 'text-[#7A7E79]'
                                  }`}
                                >
                                  {displayQty}
                                </span>
                                <span
                                  className={`min-w-[3.4rem] text-right text-[15px] font-bold tabular-nums whitespace-nowrap ${
                                    item.checked ? 'text-[#9A9E99]' : 'text-[#14251B]'
                                  }`}
                                >
                                  {formatEur(displayPrice)}
                                </span>
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>

      {/* Floating Bottom Bar: Share + Copy List & Trolley Progress */}
      {shopList.items.length > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[66px] z-20 px-4 sm:bottom-5">
          <div className="pointer-events-auto mx-auto flex max-w-xl items-center gap-2.5">
            <button
              type="button"
              onClick={handleShare}
              aria-label="Share grocery list"
              title="Share grocery list"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white text-[#14301E] shadow-[0_6px_20px_rgba(20,48,30,0.14)] ring-1 ring-[#E4DFD4] transition hover:bg-[#FAF8F4] active:scale-95"
            >
              <Share2 className="h-5 w-5" />
            </button>

            <button
              type="button"
              onClick={copyPlainText}
              className="flex h-12 flex-1 items-center justify-center gap-2.5 rounded-full bg-[#D4F24B] px-5 text-[15px] font-bold text-[#14301E] shadow-[0_6px_20px_rgba(20,48,30,0.16)] transition hover:bg-[#cae93e] active:scale-[0.99]"
            >
              {copied ? (
                <>
                  <Check className="h-4.5 w-4.5 stroke-[2.5]" />
                  <span>Copied to clipboard!</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
                  <span>Copy grocery list</span>
                </>
              )}
              <span
                className={`ml-0.5 rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                  allChecked
                    ? 'bg-[#14301E] text-[#D4F24B]'
                    : 'bg-[#14301E]/12 text-[#14301E]'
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
