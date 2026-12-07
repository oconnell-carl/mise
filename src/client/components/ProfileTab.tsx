import { useEffect, useState } from 'react';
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
} from '../../shared/types.js';
import { formatEur } from '../../shared/units.js';
import {
  CurvedHeader,
  ForestButton,
  LimeButton,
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

const MIN_BUDGET = 15;
const MAX_BUDGET = 500;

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
  const [budgetDraft, setBudgetDraft] = useState(settings.weeklyBudgetEur);
  const [storeSearch, setStoreSearch] = useState('');
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [priceDraft, setPriceDraft] = useState({ priceEur: '', packSize: '' });

  useEffect(() => {
    setBudgetDraft(settings.weeklyBudgetEur);
  }, [settings.weeklyBudgetEur]);

  const commitBudget = (value: number) => {
    const clamped = Math.min(MAX_BUDGET, Math.max(MIN_BUDGET, Math.round(value)));
    setBudgetDraft(clamped);
    if (clamped !== settings.weeklyBudgetEur) {
      void onUpdateSettings({ weeklyBudgetEur: clamped });
    }
  };

  const budgetSliderPct = Math.min(
    100,
    Math.max(0, ((budgetDraft - MIN_BUDGET) / (MAX_BUDGET - MIN_BUDGET)) * 100)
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
      {/* Curved Forest-Green Profile Summary Header */}
      <CurvedHeader>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-lime">
              Household Profile
            </div>
            <h1 className="text-2xl font-bold text-white sm:text-3xl">Preferences &amp; Stores</h1>
            <p className="text-xs text-white/75">
              Everything stays local on your device — budget caps, dietary rules, and Irish supermarket prices.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <div className="rounded-2xl bg-white/10 px-3.5 py-2 text-right backdrop-blur-xs">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-white/70">
                Weekly Cap
              </div>
              <div className="text-lg font-bold tabular-nums text-lime">
                {formatEur(settings.weeklyBudgetEur)}
              </div>
            </div>
            <div className="rounded-2xl bg-white/10 px-3.5 py-2 text-right backdrop-blur-xs">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-white/70">
                Cooking For
              </div>
              <div className="text-lg font-bold tabular-nums text-white">
                {settings.servings} {settings.servings === 1 ? 'person' : 'people'}
              </div>
            </div>
          </div>
        </div>
      </CurvedHeader>

      {/* Card 1: Household Budget & Servings */}
      <SettingsCard
        title="Household Budget & Servings"
        subtitle="Weekly meal plans will never silently exceed your EUR budget cap."
        icon={<Wallet className="h-5 w-5" />}
      >
        <div className="grid gap-5 md:grid-cols-2">
          {/* Budget Slider + Numeric Input */}
          <div className="rounded-2xl border border-border-warm bg-cream/70 p-4 space-y-4">
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-sage">Weekly grocery cap</div>
                <div className="mt-0.5 text-3xl font-extrabold tabular-nums text-forest">
                  {formatEur(budgetDraft)}
                </div>
              </div>
              <label className="flex items-center gap-1.5 text-xs font-medium text-sage">
                <span>Exact €</span>
                <input
                  type="number"
                  aria-label="Weekly Budget Cap (EUR)"
                  min={MIN_BUDGET}
                  max={MAX_BUDGET}
                  step={5}
                  value={budgetDraft}
                  onChange={(e) => setBudgetDraft(Number(e.target.value) || MIN_BUDGET)}
                  onBlur={() => commitBudget(budgetDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitBudget(budgetDraft);
                  }}
                  className="w-20 rounded-xl border border-border-warm bg-surface px-2.5 py-1.5 text-right text-sm font-bold tabular-nums text-forest focus:border-forest focus:outline-none"
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <input
                type="range"
                aria-label="Weekly budget slider"
                min={MIN_BUDGET}
                max={MAX_BUDGET}
                step={5}
                value={budgetDraft}
                onChange={(e) => setBudgetDraft(Number(e.target.value))}
                onMouseUp={() => commitBudget(budgetDraft)}
                onTouchEnd={() => commitBudget(budgetDraft)}
                onKeyUp={() => commitBudget(budgetDraft)}
                className="mise-slider w-full"
                style={{
                  background: `linear-gradient(to right, #D8F94A 0%, #D8F94A ${budgetSliderPct}%, #E5E6DC ${budgetSliderPct}%, #E5E6DC 100%)`,
                }}
              />
              <div className="flex justify-between text-[11px] font-medium tabular-nums text-sage">
                <span>€{MIN_BUDGET}</span>
                <span>€{MAX_BUDGET}</span>
              </div>
            </div>
          </div>

          {/* Servings Stepper */}
          <div className="flex flex-col justify-between rounded-2xl border border-border-warm bg-cream/70 p-4 gap-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-lime text-forest">
                  <Users className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-forest">Cooking for</div>
                  <div className="text-xs text-sage">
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
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-border-warm bg-surface text-forest shadow-xs transition hover:bg-mist disabled:opacity-40"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="w-7 text-center text-lg font-bold tabular-nums text-forest">
                  {settings.servings}
                </span>
                <button
                  type="button"
                  aria-label="Increase household servings"
                  disabled={settings.servings >= 12}
                  onClick={() =>
                    void onUpdateSettings({ servings: Math.min(12, settings.servings + 1) })
                  }
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-border-warm bg-surface text-forest shadow-xs transition hover:bg-mist disabled:opacity-40"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="border-t border-border-warm pt-3 text-xs text-sage">
              All recipes, nutrition estimates, and shopping list quantities automatically scale to{' '}
              <strong className="font-semibold text-forest">{settings.servings} servings</strong>.
            </div>
          </div>
        </div>
      </SettingsCard>

      {/* Card 2: Dietary & Allergens */}
      <SettingsCard
        title="Dietary & Allergens"
        subtitle="Shape your meal plans and strictly block any allergens."
        icon={<Utensils className="h-5 w-5" />}
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="text-xs font-semibold text-sage">Dietary preferences</div>
            <div className="flex flex-wrap gap-2">
              {ALL_DIETARY_TAGS.map((tag: DietaryTag) => {
                const active = settings.dietaryPreferences.includes(tag);
                return (
                  <ToggleChip
                    key={tag}
                    label={tag}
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

          <div className="border-t border-border-warm pt-4 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-danger">
              <ShieldAlert className="h-3.5 w-3.5" />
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

      {/* Card 3: Kitchen Appliances */}
      <SettingsCard
        title="Kitchen Appliances"
        subtitle="Only recipes compatible with your available equipment are suggested."
        icon={<ChefHat className="h-5 w-5" />}
      >
        <div className="flex flex-wrap gap-2">
          {ALL_APPLIANCES.map((app: Appliance) => {
            const active = settings.availableAppliances.includes(app);
            return (
              <ToggleChip
                key={app}
                label={app}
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

      {/* Card 4: Irish Supermarket & Live Price Sync */}
      <SettingsCard
        title="Irish Supermarket & Live Price Sync"
        subtitle={
          canPickLive
            ? 'Live storefront API sync: real brands, EUR prices, pack sizes & per-100g nutrition.'
            : selectedStore?.supportsLiveFetch
              ? 'Polite public price check (falls back cleanly to your local editable EUR catalogue).'
              : 'Local editable EUR catalogue (no public online grocery catalogue).'
        }
        icon={<Store className="h-5 w-5" />}
        action={
          <LimeButton
            size="sm"
            disabled={refreshingStore}
            onClick={() => void onRefreshStore(settings.selectedStoreId)}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshingStore ? 'animate-spin' : ''}`} />
            {refreshingStore ? 'Syncing…' : 'Refresh Live Prices'}
          </LimeButton>
        }
      >
        {/* Store Selector Pills */}
        <div className="flex flex-wrap gap-2">
          {stores.map((s) => {
            const active = s.id === settings.selectedStoreId;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => void onUpdateSettings({ selectedStoreId: s.id })}
                className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold transition ${
                  active
                    ? 'border-forest bg-forest text-white shadow-xs'
                    : 'border-border-warm bg-cream text-forest hover:bg-mist'
                }`}
              >
                <span>{s.name}</span>
                {s.supportsLiveFetch && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                      active ? 'bg-lime text-forest' : 'bg-lime-soft text-forest'
                    }`}
                  >
                    Live
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Ingredient Search */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-sage-light" />
          <input
            value={storeSearch}
            onChange={(e) => setStoreSearch(e.target.value)}
            placeholder={`Filter ${selectedStore?.name ?? 'store'} ingredients…`}
            className="w-full rounded-2xl border border-border-warm bg-cream py-2.5 pl-10 pr-4 text-xs text-forest placeholder:text-sage-light focus:border-forest focus:bg-surface focus:outline-none"
          />
        </div>

        {/* Price Catalogue Table */}
        <div className="overflow-x-auto rounded-2xl border border-border-warm">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border-warm bg-cream text-[11px] font-semibold uppercase tracking-wide text-sage">
                <th className="px-3.5 py-2.5">Ingredient &amp; Brand</th>
                <th className="px-3 py-2.5">Nutrition / 100g</th>
                <th className="px-3 py-2.5">Pack</th>
                <th className="px-3 py-2.5">Price</th>
                <th className="px-3 py-2.5">Source</th>
                <th className="px-3.5 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-warm/70 bg-surface">
              {filteredIngredients.map((ing) => {
                const p = priceByIng.get(ing.id);
                const isEditing = editingPriceId === ing.id;
                const nutr = p?.nutritionPer100 ?? ing.nutritionPer100;
                return (
                  <tr key={ing.id} className="hover:bg-cream/50">
                    <td className="px-3.5 py-2.5">
                      <div className="flex items-center gap-2.5">
                        {p?.imageUrl && (
                          <img
                            src={p.imageUrl}
                            alt=""
                            className="h-9 w-9 shrink-0 rounded-xl border border-border-warm bg-white object-contain p-0.5"
                            loading="lazy"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="font-semibold text-forest">{ing.name}</div>
                          <div className="max-w-[230px] truncate text-[11px] text-sage">
                            {p?.brand ? <span className="font-medium text-forest">{p.brand}</span> : null}
                            {p?.brand && p?.productName ? ' · ' : ''}
                            {p?.productName ?? ing.aisle}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 tabular-nums text-[11px] text-sage">
                      <div className="font-medium text-forest">
                        {nutr.kcal} kcal · {nutr.proteinG}g P
                      </div>
                      <div className="text-[10px] text-sage">
                        {nutr.carbsG}g C · {nutr.fatG}g F
                      </div>
                    </td>
                    <td className="px-3 py-2.5 tabular-nums text-forest">
                      {isEditing ? (
                        <input
                          type="number"
                          value={priceDraft.packSize}
                          onChange={(e) =>
                            setPriceDraft((d) => ({ ...d, packSize: e.target.value }))
                          }
                          className="w-20 rounded-xl border border-border-warm bg-cream px-2 py-1 text-xs font-semibold tabular-nums text-forest focus:border-forest focus:outline-none"
                        />
                      ) : (
                        <div>
                          <div className="font-medium">{`${p?.packSize ?? '-'} ${p?.packUnit ?? ing.baseUnit}`}</div>
                          {p?.pricePerUnit && (
                            <div className="text-[10px] text-sage">{p.pricePerUnit}</div>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-bold tabular-nums text-forest">
                      {isEditing ? (
                        <input
                          type="number"
                          step="0.01"
                          value={priceDraft.priceEur}
                          onChange={(e) =>
                            setPriceDraft((d) => ({ ...d, priceEur: e.target.value }))
                          }
                          className="w-20 rounded-xl border border-border-warm bg-cream px-2 py-1 text-xs font-semibold tabular-nums text-forest focus:border-forest focus:outline-none"
                        />
                      ) : p ? (
                        formatEur(p.priceEur)
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <TagPill variant={p?.source === 'live' ? 'lime' : 'neutral'}>
                        {p?.source ?? 'local'}
                      </TagPill>
                    </td>
                    <td className="px-3.5 py-2.5 text-right whitespace-nowrap space-x-2">
                      {isEditing ? (
                        <ForestButton
                          size="sm"
                          onClick={async () => {
                            const priceEur = Number(priceDraft.priceEur);
                            const packSize = Number(priceDraft.packSize);
                            if (
                              !Number.isFinite(priceEur) ||
                              !Number.isFinite(packSize) ||
                              packSize <= 0
                            ) {
                              return;
                            }
                            await onSavePrice(settings.selectedStoreId, ing.id, {
                              priceEur,
                              packSize,
                            });
                            setEditingPriceId(null);
                          }}
                        >
                          Save
                        </ForestButton>
                      ) : (
                        <>
                          {canPickLive && (
                            <button
                              type="button"
                              onClick={() => onOpenProductPicker(ing)}
                              className="font-semibold text-forest underline decoration-lime decoration-2 underline-offset-2 hover:text-forest-hover"
                            >
                              Brand
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPriceId(ing.id);
                              setPriceDraft({
                                priceEur: String(p?.priceEur ?? 1.5),
                                packSize: String(p?.packSize ?? 100),
                              });
                            }}
                            className="font-semibold text-sage hover:text-forest"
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

      {/* Card 5: Onboarding & Setup */}
      <SettingsCard
        title="Guided Setup"
        subtitle="Walk through your weekly budget, dietary goals, kitchen appliances, and supermarket again."
        icon={<RotateCcw className="h-5 w-5" />}
        action={
          <SecondaryButton size="sm" onClick={onRestartOnboarding}>
            <RotateCcw className="h-3.5 w-3.5" />
            Re-run Onboarding
          </SecondaryButton>
        }
      >
        <p className="text-xs text-sage">
          Your saved recipes, meal plans, and custom store prices are preserved when you re-run onboarding.
        </p>
      </SettingsCard>
    </div>
  );
}
