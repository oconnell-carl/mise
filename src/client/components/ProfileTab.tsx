import { useState } from 'react';
import {
  Wallet,
  Utensils,
  ChefHat,
  Store,
  RefreshCw,
  Search,
  Minus,
  Plus,
  RotateCcw,
  Users,
  ShieldAlert,
} from 'lucide-react';
import {
  ALL_ALLERGENS,
  ALL_APPLIANCES,
  ALL_DIETARY_TAGS,
  type Allergen,
  type Appliance,
  type DietaryTag,
  type HouseholdSettings,
  type IngredientCatalogItem,
  type StoreId,
  type StoreInfo,
  type StorePrice,
  MAX_WEEKLY_BUDGET_EUR,
  MIN_WEEKLY_BUDGET_EUR,
} from '../../shared/types.js';
import { INGREDIENT_BOUNDS } from '../../shared/ingredientResolution.js';
import { formatEur } from '../../shared/units.js';
import { safeExternalUrl } from '../recipeDisplay.js';
import {
  CurvedHeader,
  InkButton,
  PrimaryButton,
  SecondaryButton,
  SettingsCard,
  TagPill,
  ToggleChip,
} from './ui/index.js';

interface ProfileTabProps {
  settings: HouseholdSettings;
  stores: StoreInfo[];
  selectedStore: StoreInfo | null;
  ingredients: IngredientCatalogItem[];
  prices: StorePrice[];
  refreshingStore: boolean;
  onUpdateSettings: (patch: Partial<HouseholdSettings>) => Promise<void>;
  onRefreshStore: (storeId: StoreId) => Promise<void>;
  onOpenProductPicker: (ing: IngredientCatalogItem) => void;
  onSavePrice: (
    storeId: StoreId,
    ingredientId: string,
    payload: { priceEur: number; packSize: number }
  ) => Promise<void>;
  onRestartOnboarding: () => void;
}

export type BudgetCommit = { budgetDraft: number; persist: boolean };

export function resolveBudgetCommit(value: number, savedBudgetEur: number): BudgetCommit {
  const rounded = Math.round(value * 100) / 100;
  const budgetDraft = Math.min(
    MAX_WEEKLY_BUDGET_EUR,
    Math.max(MIN_WEEKLY_BUDGET_EUR, rounded)
  );
  return { budgetDraft, persist: budgetDraft !== savedBudgetEur };
}

export type StorePriceDraftResult =
  | { ok: true; priceEur: number; packSize: number }
  | { ok: false; error: string };

export function parseStorePriceDraft(draft: {
  priceEur: string;
  packSize: string;
}): StorePriceDraftResult {
  const trimmedPrice = draft.priceEur.trim();
  const trimmedPack = draft.packSize.trim();
  if (!trimmedPrice || !trimmedPack) {
    return {
      ok: false,
      error: 'Enter both a price above €0.00 and a positive pack size.',
    };
  }
  const rawPriceEur = Number(trimmedPrice);
  const packSize = Number(trimmedPack);
  const roundedPriceEur = Math.round(rawPriceEur * 100) / 100;
  if (
    !Number.isFinite(rawPriceEur) ||
    rawPriceEur <= 0 ||
    roundedPriceEur <= 0 ||
    rawPriceEur > INGREDIENT_BOUNDS.maxStorePriceEur
  ) {
    return {
      ok: false,
      error: `Price must be between €0.01 and €${INGREDIENT_BOUNDS.maxStorePriceEur}.`,
    };
  }
  if (
    !Number.isFinite(packSize) ||
    packSize <= 0 ||
    packSize > INGREDIENT_BOUNDS.maxPackSize
  ) {
    return {
      ok: false,
      error: `Pack size must be greater than 0 and at most ${INGREDIENT_BOUNDS.maxPackSize}.`,
    };
  }
  return { ok: true, priceEur: roundedPriceEur, packSize };
}

export function ProfileTab({
  settings,
  stores,
  selectedStore,
  ingredients,
  prices,
  refreshingStore,
  onUpdateSettings,
  onRefreshStore,
  onOpenProductPicker,
  onSavePrice,
  onRestartOnboarding,
}: ProfileTabProps) {
  const [prevBudgetEur, setPrevBudgetEur] = useState(settings.weeklyBudgetEur);
  const [budgetDraft, setBudgetDraft] = useState(settings.weeklyBudgetEur);
  const [storeSearch, setStoreSearch] = useState('');
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [priceDraft, setPriceDraft] = useState({ priceEur: '', packSize: '' });
  const [priceError, setPriceError] = useState<string | null>(null);
  const [savingPrice, setSavingPrice] = useState(false);

  const activeDraftValidation =
    editingPriceId !== null ? parseStorePriceDraft(priceDraft) : null;
  const displayedPriceError =
    editingPriceId !== null
      ? priceError ?? (activeDraftValidation && !activeDraftValidation.ok ? activeDraftValidation.error : null)
      : null;

  if (prevBudgetEur !== settings.weeklyBudgetEur) {
    setPrevBudgetEur(settings.weeklyBudgetEur);
    setBudgetDraft(settings.weeklyBudgetEur);
  }

  const commitBudget = (value: number) => {
    const commit = resolveBudgetCommit(value, settings.weeklyBudgetEur);
    setBudgetDraft(commit.budgetDraft);
    if (commit.persist) {
      void onUpdateSettings({ weeklyBudgetEur: commit.budgetDraft });
    }
  };

  const budgetSliderPct = Math.min(
    100,
    Math.max(
      0,
      ((budgetDraft - MIN_WEEKLY_BUDGET_EUR) /
        (MAX_WEEKLY_BUDGET_EUR - MIN_WEEKLY_BUDGET_EUR)) *
        100
    )
  );

  const storePricesForSelected = prices.filter((p) => p.storeId === settings.selectedStoreId);
  const priceByIng = new Map(storePricesForSelected.map((p) => [p.ingredientId, p]));
  const filteredIngredients = ingredients.filter((i) =>
    storeSearch.trim() ? i.name.toLowerCase().includes(storeSearch.toLowerCase()) : true
  );

  const canPickLive =
    settings.selectedStoreId === 'dunnes' || settings.selectedStoreId === 'supervalu';

  return (
    <div className="space-y-5">
      <CurvedHeader>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-medium text-copper-light">
              Household profile
            </div>
            <h1 className="font-display text-3xl font-medium text-ivory sm:text-4xl">
              Preferences &amp; stores
            </h1>
            <p className="max-w-xl text-xs leading-relaxed text-ivory/75">
              Everything stays local on your device — budget caps, dietary rules, and Irish supermarket prices.
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <div className="rounded-xl border border-ivory/12 bg-ivory/8 px-3.5 py-2 text-right">
              <div className="text-[11px] font-medium text-ivory/70">Weekly cap</div>
              <div className="font-display text-xl font-medium tabular-nums text-copper-light">
                {formatEur(settings.weeklyBudgetEur)}
              </div>
            </div>
            <div className="rounded-xl border border-ivory/12 bg-ivory/8 px-3.5 py-2 text-right">
              <div className="text-[11px] font-medium text-ivory/70">Cooking for</div>
              <div className="font-display text-xl font-medium tabular-nums text-ivory">
                {settings.servings} {settings.servings === 1 ? 'person' : 'people'}
              </div>
            </div>
          </div>
        </div>
      </CurvedHeader>

      <SettingsCard
        title="Household budget & servings"
        subtitle="Weekly meal plans never silently exceed your EUR budget cap."
        icon={<Wallet className="h-5 w-5 stroke-[1.5]" />}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-4 rounded-xl border border-rule bg-linen/70 p-4">
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-umber">Weekly grocery cap</div>
                <div className="mt-0.5 font-display text-3xl font-medium tabular-nums text-ink">
                  {formatEur(budgetDraft)}
                </div>
              </div>
              <label className="flex items-center gap-1.5 text-xs font-medium text-umber">
                <span>Exact €</span>
                <input
                  type="number"
                  aria-label="Weekly Budget Cap (EUR)"
                  min={MIN_WEEKLY_BUDGET_EUR}
                  max={MAX_WEEKLY_BUDGET_EUR}
                  step={5}
                  value={budgetDraft}
                  onChange={(e) => setBudgetDraft(Number(e.target.value) || MIN_WEEKLY_BUDGET_EUR)}
                  onBlur={() => commitBudget(budgetDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitBudget(budgetDraft);
                  }}
                  className="w-20 rounded-lg border border-rule bg-ivory px-2.5 py-1.5 text-right text-sm font-semibold tabular-nums text-ink focus:border-ink focus:outline-none"
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <input
                type="range"
                aria-label="Weekly budget slider"
                min={MIN_WEEKLY_BUDGET_EUR}
                max={MAX_WEEKLY_BUDGET_EUR}
                step={5}
                value={budgetDraft}
                onChange={(e) => setBudgetDraft(Number(e.target.value))}
                onMouseUp={() => commitBudget(budgetDraft)}
                onTouchEnd={() => commitBudget(budgetDraft)}
                onKeyUp={() => commitBudget(budgetDraft)}
                className="mise-slider w-full"
                style={{
                  background: `linear-gradient(to right, var(--mise-copper) 0%, var(--mise-copper) ${budgetSliderPct}%, var(--mise-rule) ${budgetSliderPct}%, var(--mise-rule) 100%)`,
                }}
              />
              <div className="flex justify-between text-xs tabular-nums text-ash">
                <span>€{MIN_WEEKLY_BUDGET_EUR}</span>
                <span>€{MAX_WEEKLY_BUDGET_EUR}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-4 rounded-xl border border-rule bg-linen/70 p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-copper-soft text-copper">
                  <Users className="h-5 w-5 stroke-[1.5]" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-ink">Cooking for</div>
                  <div className="text-xs text-umber">
                    {settings.servings} {settings.servings === 1 ? 'person' : 'people'} per meal
                  </div>
                </div>
              </div>

              <div className="inline-flex items-center gap-2.5">
                <button
                  type="button"
                  aria-label="Decrease household servings"
                  disabled={settings.servings <= 1}
                  onClick={() =>
                    void onUpdateSettings({ servings: Math.max(1, settings.servings - 1) })
                  }
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-rule bg-ivory text-ink transition-colors duration-150 hover:bg-stone disabled:opacity-40"
                >
                  <Minus className="h-4 w-4 stroke-[1.75]" />
                </button>
                <span className="w-7 text-center text-lg font-semibold tabular-nums text-ink">
                  {settings.servings}
                </span>
                <button
                  type="button"
                  aria-label="Increase household servings"
                  disabled={settings.servings >= 12}
                  onClick={() =>
                    void onUpdateSettings({ servings: Math.min(12, settings.servings + 1) })
                  }
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-rule bg-ivory text-ink transition-colors duration-150 hover:bg-stone disabled:opacity-40"
                >
                  <Plus className="h-4 w-4 stroke-[1.75]" />
                </button>
              </div>
            </div>

            <div className="border-t border-rule pt-3 text-xs text-umber">
              All recipes, nutrition estimates, and shopping list quantities automatically scale to{' '}
              <strong className="font-semibold text-ink">{settings.servings} servings</strong>.
            </div>
          </div>
        </div>
      </SettingsCard>

      <SettingsCard
        title="Dietary & allergens"
        subtitle="Shape your meal plans and strictly block any allergens."
        icon={<Utensils className="h-5 w-5 stroke-[1.5]" />}
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="text-xs font-medium text-umber">Dietary preferences</div>
            <div className="flex flex-wrap gap-2">
              {ALL_DIETARY_TAGS.map((tag: DietaryTag) => {
                const active = settings.dietaryPreferences.includes(tag);
                return (
                  <ToggleChip
                    key={tag}
                    label={tag.replace(/-/g, ' ')}
                    active={active}
                    onClick={() =>
                      void onUpdateSettings({
                        dietaryPreferences: active
                          ? settings.dietaryPreferences.filter((x) => x !== tag)
                          : [...settings.dietaryPreferences, tag],
                      })
                    }
                  />
                );
              })}
            </div>
          </div>

          <div className="space-y-2 border-t border-rule pt-4">
            <div className="flex items-center gap-1.5 text-xs font-medium text-danger">
              <ShieldAlert className="h-3.5 w-3.5 stroke-[1.75]" />
              Blocked allergens (strictly excluded from plans &amp; swaps)
            </div>
            <div className="flex flex-wrap gap-2">
              {ALL_ALLERGENS.map((al: Allergen) => {
                const active = settings.blockedAllergens.includes(al);
                return (
                  <ToggleChip
                    key={al}
                    label={`No ${al}`}
                    active={active}
                    tone="danger"
                    onClick={() =>
                      void onUpdateSettings({
                        blockedAllergens: active
                          ? settings.blockedAllergens.filter((x) => x !== al)
                          : [...settings.blockedAllergens, al],
                      })
                    }
                  />
                );
              })}
            </div>
          </div>
        </div>
      </SettingsCard>

      <SettingsCard
        title="Kitchen appliances"
        subtitle="Only recipes compatible with your available equipment are suggested."
        icon={<ChefHat className="h-5 w-5 stroke-[1.5]" />}
      >
        <div className="flex flex-wrap gap-2">
          {ALL_APPLIANCES.map((app: Appliance) => {
            const active = settings.availableAppliances.includes(app);
            return (
              <ToggleChip
                key={app}
                label={app.replace(/-/g, ' ')}
                active={active}
                onClick={() =>
                  void onUpdateSettings({
                    availableAppliances: active
                      ? settings.availableAppliances.filter((x) => x !== app)
                      : [...settings.availableAppliances, app],
                  })
                }
              />
            );
          })}
        </div>
      </SettingsCard>

      <SettingsCard
        title="Irish supermarket & live price sync"
        subtitle={
          canPickLive
            ? 'Live storefront API sync: real brands, EUR prices, pack sizes and per-100g nutrition.'
            : selectedStore?.supportsLiveFetch
              ? 'Polite public price check (falls back cleanly to your local editable EUR catalogue).'
              : 'Local editable EUR catalogue (no public online grocery catalogue).'
        }
        icon={<Store className="h-5 w-5 stroke-[1.5]" />}
        action={
          <PrimaryButton
            size="sm"
            disabled={refreshingStore}
            onClick={() => void onRefreshStore(settings.selectedStoreId)}
          >
            <RefreshCw className={`h-3.5 w-3.5 stroke-[1.75] ${refreshingStore ? 'animate-spin' : ''}`} />
            {refreshingStore ? 'Syncing…' : 'Refresh live prices'}
          </PrimaryButton>
        }
      >
        <div className="flex flex-wrap gap-2">
          {stores.map((s) => {
            const active = s.id === settings.selectedStoreId;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setEditingPriceId(null);
                  setPriceError(null);
                  void onUpdateSettings({ selectedStoreId: s.id });
                }}
                className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors duration-150 ${
                  active
                    ? 'border-ink bg-ink text-ivory'
                    : 'border-rule bg-linen text-ink hover:bg-stone'
                }`}
              >
                <span>{s.name}</span>
                {s.supportsLiveFetch && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                      active ? 'bg-copper-light text-ink' : 'bg-herb-soft text-herb'
                    }`}
                  >
                    Live
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 stroke-[1.5] text-ash" />
          <input
            value={storeSearch}
            onChange={(e) => setStoreSearch(e.target.value)}
            placeholder={`Filter ${selectedStore?.name ?? 'store'} ingredients`}
            className="h-10 w-full rounded-xl border border-rule bg-linen pl-10 pr-4 text-xs text-ink placeholder:text-ash focus:border-ink focus:bg-ivory focus:outline-none"
          />
        </div>

        {displayedPriceError && (
          <div
            role="alert"
            className="rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2 text-xs font-medium text-danger"
          >
            {displayedPriceError}
          </div>
        )}

        <div className="overflow-x-auto rounded-xl border border-rule">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-rule bg-linen text-xs font-medium text-umber">
                <th className="px-3.5 py-2.5">Ingredient &amp; brand</th>
                <th className="px-3 py-2.5">Nutrition / 100g</th>
                <th className="px-3 py-2.5">Pack</th>
                <th className="px-3 py-2.5">Price</th>
                <th className="px-3 py-2.5">Source</th>
                <th className="px-3.5 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule/80 bg-ivory">
              {filteredIngredients.map((ing) => {
                const p = priceByIng.get(ing.id);
                const isEditing = editingPriceId === ing.id;
                const nutr = p?.nutritionPer100 ?? ing.nutritionPer100;
                return (
                  <tr key={ing.id} className="hover:bg-linen/60">
                    <td className="px-3.5 py-2.5">
                      <div className="flex items-center gap-2.5">
                        {safeExternalUrl(p?.imageUrl) && (
                          <img
                            src={safeExternalUrl(p?.imageUrl)!}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="h-9 w-9 shrink-0 rounded-lg border border-rule bg-white object-contain p-0.5"
                            loading="lazy"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="font-medium text-ink">{ing.name}</div>
                          <div className="max-w-[230px] truncate text-[11px] text-ash">
                            {p?.brand ? <span className="font-medium text-umber">{p.brand}</span> : null}
                            {p?.brand && p?.productName ? ' · ' : ''}
                            {p?.productName ?? ing.aisle}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 tabular-nums text-[11px] text-umber">
                      <div className="font-medium text-ink">
                        {nutr.kcal} kcal · {nutr.proteinG}g P
                      </div>
                      <div className="text-[11px] text-ash">
                        {nutr.carbsG}g C · {nutr.fatG}g F
                      </div>
                    </td>
                    <td className="px-3 py-2.5 tabular-nums text-ink">
                      {isEditing ? (
                        <input
                          type="number"
                          min="0.01"
                          max={INGREDIENT_BOUNDS.maxPackSize}
                          step="any"
                          required
                          aria-label={`Pack size for ${ing.name}`}
                          value={priceDraft.packSize}
                          onChange={(e) => {
                            setPriceError(null);
                            setPriceDraft((d) => ({ ...d, packSize: e.target.value }));
                          }}
                          className="w-20 rounded-lg border border-rule bg-linen px-2 py-1 text-xs font-medium tabular-nums text-ink focus:border-ink focus:outline-none"
                        />
                      ) : (
                        <div>
                          <div className="font-medium">{`${p?.packSize ?? '-'} ${p?.packUnit ?? ing.baseUnit}`}</div>
                          {p?.pricePerUnit && (
                            <div className="text-[11px] text-ash">{p.pricePerUnit}</div>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-semibold tabular-nums text-ink">
                      {isEditing ? (
                        <input
                          type="number"
                          min="0.01"
                          max={INGREDIENT_BOUNDS.maxStorePriceEur}
                          step="0.01"
                          required
                          aria-label={`Price in EUR for ${ing.name}`}
                          value={priceDraft.priceEur}
                          onChange={(e) => {
                            setPriceError(null);
                            setPriceDraft((d) => ({ ...d, priceEur: e.target.value }));
                          }}
                          className="w-20 rounded-lg border border-rule bg-linen px-2 py-1 text-xs font-medium tabular-nums text-ink focus:border-ink focus:outline-none"
                        />
                      ) : p ? (
                        formatEur(p.priceEur)
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <TagPill variant={p?.source === 'live' ? 'herb' : 'neutral'}>
                        {p?.source ?? 'local'}
                      </TagPill>
                    </td>
                    <td className="space-x-2.5 whitespace-nowrap px-3.5 py-2.5 text-right">
                      {isEditing ? (
                        <>
                          <InkButton
                            size="sm"
                            disabled={savingPrice || !activeDraftValidation?.ok}
                            onClick={async () => {
                              const parsed = parseStorePriceDraft(priceDraft);
                              if (!parsed.ok) {
                                setPriceError(parsed.error);
                                return;
                              }
                              setSavingPrice(true);
                              setPriceError(null);
                              try {
                                await onSavePrice(settings.selectedStoreId, ing.id, {
                                  priceEur: parsed.priceEur,
                                  packSize: parsed.packSize,
                                });
                                setEditingPriceId(null);
                              } catch (err) {
                                setPriceError(
                                  err instanceof Error
                                    ? err.message
                                    : 'Could not save store price.'
                                );
                              } finally {
                                setSavingPrice(false);
                              }
                            }}
                          >
                            Save
                          </InkButton>
                          <button
                            type="button"
                            disabled={savingPrice}
                            onClick={() => {
                              setEditingPriceId(null);
                              setPriceError(null);
                            }}
                            className="font-medium text-umber transition-colors duration-150 hover:text-ink disabled:opacity-40"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          {canPickLive && (
                            <button
                              type="button"
                              onClick={() => onOpenProductPicker(ing)}
                              className="font-medium text-copper underline decoration-copper/40 underline-offset-2 transition-colors duration-150 hover:decoration-copper"
                            >
                              Brand
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPriceId(ing.id);
                              setPriceError(null);
                              setPriceDraft({
                                priceEur: String(p?.priceEur ?? 1.5),
                                packSize: String(p?.packSize ?? 100),
                              });
                            }}
                            className="font-medium text-umber transition-colors duration-150 hover:text-ink"
                          >
                            Edit
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </SettingsCard>

      <SettingsCard
        title="Guided setup"
        subtitle="Walk through your weekly budget, dietary goals, kitchen appliances, and supermarket again."
        icon={<RotateCcw className="h-5 w-5 stroke-[1.5]" />}
        action={
          <SecondaryButton size="sm" onClick={onRestartOnboarding}>
            <RotateCcw className="h-3.5 w-3.5 stroke-[1.75]" />
            Re-run setup
          </SecondaryButton>
        }
      >
        <p className="text-xs text-umber">
          Your saved recipes, meal plans, and custom store prices are preserved when you re-run setup.
        </p>
      </SettingsCard>
    </div>
  );
}
