import { useMemo, useState } from 'react';
import { useWhenTrue } from '../hooks/useLifecycleEffects.js';
import {
  AlertTriangle,
  Check,
  Plus,
  Search,
  ShieldCheck,
  Store,
} from 'lucide-react';
import {
  AISLE_ORDER,
  ALL_ALLERGENS,
  ALL_BASE_UNITS,
  type Aisle,
  type Allergen,
  type BaseUnit,
  type IngredientCatalogItem,
  type NutritionProfile,
  type Recipe,
  type RecipeIngredient,
  type StoreId,
  type StorePrice,
  type StoreProductCandidate,
} from '../../shared/types.js';
import {
  INGREDIENT_BOUNDS,
  hasPositiveStorePrice,
  inferBaseUnitFromRecipeUnit,
  rankCatalogMatches,
} from '../../shared/ingredientResolution.js';
import { formatEur, round2 } from '../../shared/units.js';
import { api, type CreateIngredientPayload } from '../api.js';
import { safeExternalUrl } from '../recipeDisplay.js';
import { BottomSheet, PrimaryButton, SecondaryButton, SegmentedControl } from './ui/index.js';

interface Props {
  recipe: Recipe;
  unresolvedIngredients: RecipeIngredient[];
  initialIngredientId?: string | null;
  catalog: IngredientCatalogItem[];
  prices: StorePrice[];
  storeId: StoreId;
  storeName: string;
  supportsLiveStoreSearch: boolean;
  onMatchExisting: (targetIngredientId: string, matched: IngredientCatalogItem) => Promise<void>;
  onCreateAndLink: (targetIngredientId: string, payload: CreateIngredientPayload) => Promise<void>;
  onClose: () => void;
}

type ResolveTab = 'match' | 'create';
type AllergenChoice = 'unset' | 'none' | 'selected';

const RESOLVE_TABS: ReadonlyArray<{ value: ResolveTab; label: string }> = [
  { value: 'match', label: 'Match existing' },
  { value: 'create', label: 'Create new' },
];

const UNIT_LABELS: Record<BaseUnit, string> = {
  g: 'g (grams)',
  ml: 'ml (millilitres)',
  pcs: 'pcs (pieces)',
};

export type ResolveInitialPriceDraftResult =
  | { ok: true; price: { priceEur: number; packSize: number } | null }
  | { ok: false; error: string };

export function parseResolveInitialPriceDraft(draft: {
  priceEur: string;
  packSize: string;
}): ResolveInitialPriceDraftResult {
  const trimmedPrice = draft.priceEur.trim();
  const trimmedPack = draft.packSize.trim();
  if (trimmedPrice === '' && trimmedPack === '') {
    return { ok: true, price: null };
  }
  if (trimmedPrice === '' || trimmedPack === '') {
    return {
      ok: false,
      error: 'Enter both pack price and pack size, or leave both blank.',
    };
  }
  const parsedPrice = Number(trimmedPrice);
  const roundedPriceEur = round2(parsedPrice);
  if (
    !Number.isFinite(parsedPrice) ||
    parsedPrice <= 0 ||
    roundedPriceEur < 0.01 ||
    parsedPrice > INGREDIENT_BOUNDS.maxStorePriceEur
  ) {
    return {
      ok: false,
      error: `Enter a valid pack price (€0.01 – €${INGREDIENT_BOUNDS.maxStorePriceEur}), or leave both price fields blank.`,
    };
  }
  const parsedPack = Number(trimmedPack);
  const roundedPackSize = round2(parsedPack);
  if (
    !Number.isFinite(parsedPack) ||
    parsedPack <= 0 ||
    roundedPackSize <= 0 ||
    parsedPack > INGREDIENT_BOUNDS.maxPackSize
  ) {
    return {
      ok: false,
      error: `Enter a valid pack size (> 0 and ≤ ${INGREDIENT_BOUNDS.maxPackSize}), or leave both price fields blank.`,
    };
  }
  return {
    ok: true,
    price: {
      priceEur: roundedPriceEur,
      packSize: roundedPackSize,
    },
  };
}

export function ResolveIngredientSheet({
  recipe,
  unresolvedIngredients,
  initialIngredientId,
  catalog,
  prices,
  storeId,
  storeName,
  supportsLiveStoreSearch,
  onMatchExisting,
  onCreateAndLink,
  onClose,
}: Props) {
  const [activeTargetId, setActiveTargetId] = useState<string>(
    () =>
      (initialIngredientId &&
        unresolvedIngredients.find((u) => u.ingredientId === initialIngredientId)?.ingredientId) ||
      unresolvedIngredients[0]?.ingredientId ||
      ''
  );

  const current = useMemo(() => {
    const exact = unresolvedIngredients.find((u) => u.ingredientId === activeTargetId);
    return exact ?? unresolvedIngredients[0] ?? null;
  }, [unresolvedIngredients, activeTargetId]);

  useWhenTrue(!current, onClose);

  const defaultLabelFor = (item: typeof current): string => {
    if (!item) return '';
    return item.name.trim() && item.name.trim().toLowerCase() !== item.ingredientId.toLowerCase()
      ? item.name.trim()
      : item.ingredientId.replace(/[-_]+/g, ' ');
  };

  const [prevIngredientId, setPrevIngredientId] = useState<string | null>(
    current?.ingredientId ?? null
  );
  const [tab, setTab] = useState<ResolveTab>('match');
  const [searchQuery, setSearchQuery] = useState(() => defaultLabelFor(current));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState(() => defaultLabelFor(current));
  const [aisle, setAisle] = useState<Aisle>('Pantry & Tins');
  const [baseUnit, setBaseUnit] = useState<BaseUnit>(() =>
    current ? inferBaseUnitFromRecipeUnit(current.unit) : 'g'
  );
  const [allergenChoice, setAllergenChoice] = useState<AllergenChoice>('unset');
  const [selectedAllergens, setSelectedAllergens] = useState<Allergen[]>([]);
  const [priceEurText, setPriceEurText] = useState('');
  const [packSizeText, setPackSizeText] = useState('');
  const [kcalText, setKcalText] = useState('');
  const [proteinText, setProteinText] = useState('');
  const [carbsText, setCarbsText] = useState('');
  const [fatText, setFatText] = useState('');
  const [fiberText, setFiberText] = useState('');
  const [linkedProduct, setLinkedProduct] = useState<StoreProductCandidate | null>(null);
  const [storeSearchResults, setStoreSearchResults] = useState<StoreProductCandidate[]>([]);
  const [searchingStore, setSearchingStore] = useState(false);
  const [storeSearchDone, setStoreSearchDone] = useState(false);

  if (current && current.ingredientId !== prevIngredientId) {
    setPrevIngredientId(current.ingredientId);
    if (current.ingredientId !== activeTargetId) {
      setActiveTargetId(current.ingredientId);
    }
    const defaultLabel = defaultLabelFor(current);
    setSearchQuery(defaultLabel);
    setName(defaultLabel);
    setAisle('Pantry & Tins');
    setBaseUnit(inferBaseUnitFromRecipeUnit(current.unit));
    setAllergenChoice('unset');
    setSelectedAllergens([]);
    setPriceEurText('');
    setPackSizeText('');
    setKcalText('');
    setProteinText('');
    setCarbsText('');
    setFatText('');
    setFiberText('');
    setLinkedProduct(null);
    setStoreSearchResults([]);
    setStoreSearchDone(false);
    setError(null);
    setTab('match');
  }

  const candidates = useMemo(
    () => rankCatalogMatches(searchQuery, catalog, prices, storeId),
    [searchQuery, catalog, prices, storeId]
  );

  if (!current) return null;

  const currentIdx = unresolvedIngredients.findIndex((u) => u.ingredientId === current.ingredientId);
  const progressLabel =
    unresolvedIngredients.length > 1
      ? `${currentIdx + 1} of ${unresolvedIngredients.length} unresolved in ${recipe.title}`
      : `Unresolved in ${recipe.title} (id: ${current.ingredientId})`;

  const toggleAllergen = (al: Allergen) => {
    setError(null);
    setSelectedAllergens((prev) => {
      const next = prev.includes(al) ? prev.filter((x) => x !== al) : [...prev, al];
      setAllergenChoice(next.length > 0 ? 'selected' : 'unset');
      return next;
    });
  };

  const handleSelectNoAllergens = () => {
    setError(null);
    setSelectedAllergens([]);
    setAllergenChoice('none');
  };

  const handleMatch = async (item: IngredientCatalogItem) => {
    setSubmitting(true);
    setError(null);
    try {
      await onMatchExisting(current.ingredientId, item);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not link ingredient.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSearchStore = async () => {
    const q = name.trim();
    if (!q) return;
    setSearchingStore(true);
    setStoreSearchDone(false);
    setError(null);
    try {
      const res = await api.searchStoreProducts(storeId, q);
      setStoreSearchResults(res.products.slice(0, 6));
      setStoreSearchDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not search ${storeName}.`);
    } finally {
      setSearchingStore(false);
    }
  };

  const handlePickStoreProduct = (prod: StoreProductCandidate) => {
    setLinkedProduct(prod);
    setBaseUnit(prod.packUnit);
    setPriceEurText(prod.priceEur.toFixed(2));
    setPackSizeText(String(prod.packSize));
    if (prod.nutritionPer100) {
      setKcalText(String(prod.nutritionPer100.kcal));
      setProteinText(String(prod.nutritionPer100.proteinG));
      setCarbsText(String(prod.nutritionPer100.carbsG));
      setFatText(String(prod.nutritionPer100.fatG));
      setFiberText(String(prod.nutritionPer100.fiberG));
    }
    setStoreSearchResults([]);
    setStoreSearchDone(false);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Enter an ingredient name.');
      return;
    }
    if (allergenChoice === 'unset') {
      setError('Confirm allergens or select "No allergens" before saving.');
      return;
    }

    const parsedInitialPrice = parseResolveInitialPriceDraft({
      priceEur: priceEurText,
      packSize: packSizeText,
    });
    if (!parsedInitialPrice.ok) {
      setError(parsedInitialPrice.error);
      return;
    }

    let initialPrice: CreateIngredientPayload['initialPrice'];
    if (parsedInitialPrice.price) {
      const { priceEur, packSize } = parsedInitialPrice.price;
      const sameProduct =
        linkedProduct &&
        linkedProduct.packUnit === baseUnit &&
        Math.abs(round2(linkedProduct.priceEur) - priceEur) < 0.001 &&
        Math.abs(round2(linkedProduct.packSize) - packSize) < 0.001;
      initialPrice = {
        storeId,
        priceEur,
        packSize,
        packUnit: baseUnit,
        productName: sameProduct ? linkedProduct.name : trimmedName,
        brand: sameProduct ? linkedProduct.brand : undefined,
        sku: sameProduct ? linkedProduct.sku : undefined,
        imageUrl: sameProduct ? linkedProduct.imageUrl : undefined,
        pricePerUnit: sameProduct ? linkedProduct.pricePerUnit : undefined,
        productUrl: sameProduct ? linkedProduct.productUrl : undefined,
        source: sameProduct ? 'live' : 'local',
      };
    }

    let nutritionPer100: NutritionProfile | undefined;
    const nutrInputs = [kcalText, proteinText, carbsText, fatText, fiberText].map((s) => s.trim());
    if (nutrInputs.some((s) => s !== '')) {
      if (nutrInputs.some((s) => s === '')) {
        setError('Enter all 5 nutrition fields (kcal, protein, carbs, fat, fibre), or leave them all blank.');
        return;
      }
      const parseNutrField = (raw: string, max: number): number | null => {
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0 || n > max) return null;
        return Math.round(n * 10) / 10;
      };
      const kcal = parseNutrField(nutrInputs[0]!, INGREDIENT_BOUNDS.maxKcalPer100);
      const proteinG = parseNutrField(nutrInputs[1]!, INGREDIENT_BOUNDS.maxMacroGPer100);
      const carbsG = parseNutrField(nutrInputs[2]!, INGREDIENT_BOUNDS.maxMacroGPer100);
      const fatG = parseNutrField(nutrInputs[3]!, INGREDIENT_BOUNDS.maxMacroGPer100);
      const fiberG = parseNutrField(nutrInputs[4]!, INGREDIENT_BOUNDS.maxMacroGPer100);
      if (kcal === null || proteinG === null || carbsG === null || fatG === null || fiberG === null) {
        setError(
          `Nutrition per 100 must be valid numbers (0–${INGREDIENT_BOUNDS.maxKcalPer100} kcal, 0–${INGREDIENT_BOUNDS.maxMacroGPer100}g macros).`
        );
        return;
      }
      nutritionPer100 = { kcal: Math.round(kcal), proteinG, carbsG, fatG, fiberG };
    } else if (linkedProduct?.nutritionPer100) {
      nutritionPer100 = linkedProduct.nutritionPer100;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onCreateAndLink(current.ingredientId, {
        name: trimmedName,
        aisle,
        baseUnit,
        allergens: allergenChoice === 'none' ? [] : selectedAllergens,
        nutritionPer100,
        initialPrice,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save ingredient.');
    } finally {
      setSubmitting(false);
    }
  };

  const canSaveNew = name.trim().length > 0 && allergenChoice !== 'unset' && !submitting;

  return (
    <BottomSheet
      title={`Resolve "${current.name}"`}
      subtitle={progressLabel}
      onClose={onClose}
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-4 p-5">
        <SegmentedControl
          options={RESOLVE_TABS}
          value={tab}
          onChange={(next) => {
            setTab(next);
            setError(null);
          }}
          variant="ink"
          fullWidth
        />

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.75]" />
            <span>{error}</span>
          </div>
        )}

        {tab === 'match' && (
          <div className="space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 stroke-[1.5] text-ash" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Search local catalog or ${storeName} products…`}
                aria-label="Search local ingredient catalog"
                className="h-10 w-full rounded-xl border border-rule bg-ivory pl-10 pr-4 text-sm text-ink placeholder:text-ash focus:border-ink focus:outline-none"
              />
            </div>

            {candidates.length === 0 ? (
              <div className="space-y-3 rounded-2xl border border-rule bg-ivory p-5 text-center">
                <p className="text-xs text-umber">
                  No matching ingredient in your local catalog for &ldquo;{searchQuery.trim()}&rdquo;.
                </p>
                <PrimaryButton
                  size="sm"
                  onClick={() => {
                    if (searchQuery.trim()) setName(searchQuery.trim());
                    setTab('create');
                  }}
                >
                  <Plus className="h-3.5 w-3.5 stroke-[2]" />
                  Create &ldquo;{searchQuery.trim() || current.name}&rdquo; as new ingredient
                </PrimaryButton>
              </div>
            ) : (
              <div className="max-h-72 divide-y divide-rule overflow-y-auto rounded-2xl border border-rule bg-ivory">
                {candidates.slice(0, 25).map(({ item, storePrice }) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-ink">{item.name}</span>
                        <span className="rounded bg-stone px-1.5 py-0.5 text-[10px] font-medium text-umber">
                          {item.aisle}
                        </span>
                        <span className="font-mono text-[10px] text-ash">{item.baseUnit}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-umber">
                        {hasPositiveStorePrice(storePrice) ? (
                          <span className="tabular-nums">
                            {storePrice.productName} · {formatEur(storePrice.priceEur)} /{' '}
                            {storePrice.packSize}
                            {storePrice.packUnit}
                          </span>
                        ) : (
                          <span className="text-ash">No {storeName} price yet</span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        {item.allergens.length > 0 ? (
                          item.allergens.map((a) => (
                            <span
                              key={a}
                              className="rounded border border-saffron/30 bg-saffron-soft px-1.5 py-0.5 text-[10px] font-medium capitalize text-ink"
                            >
                              {a}
                            </span>
                          ))
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded bg-herb-soft px-1.5 py-0.5 text-[10px] font-medium text-herb">
                            <ShieldCheck className="h-3 w-3 stroke-[1.75]" />
                            No allergens
                          </span>
                        )}
                      </div>
                    </div>
                    <SecondaryButton
                      size="sm"
                      disabled={submitting}
                      onClick={() => handleMatch(item)}
                    >
                      {submitting ? 'Linking…' : 'Match'}
                    </SecondaryButton>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between pt-1 text-xs text-umber">
              <span>Not in the list?</span>
              <button
                type="button"
                onClick={() => {
                  if (searchQuery.trim()) setName(searchQuery.trim());
                  setTab('create');
                }}
                className="inline-flex items-center gap-1 font-medium text-copper hover:underline"
              >
                <Plus className="h-3.5 w-3.5 stroke-[2]" />
                Create a new local ingredient
              </button>
            </div>
          </div>
        )}

        {tab === 'create' && (
          <form onSubmit={handleCreateSubmit} className="space-y-4 text-xs">
            <label className="block space-y-1">
              <span className="font-medium text-umber">Ingredient name</span>
              <input
                required
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Satay paste"
                className="w-full rounded-xl border border-rule bg-ivory px-3.5 py-2.5 text-sm text-ink placeholder:text-ash focus:border-ink focus:outline-none"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="font-medium text-umber">Aisle</span>
                <select
                  value={aisle}
                  onChange={(e) => setAisle(e.target.value as Aisle)}
                  className="w-full rounded-xl border border-rule bg-ivory px-3 py-2.5 text-sm text-ink focus:border-ink focus:outline-none"
                >
                  {AISLE_ORDER.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="font-medium text-umber">Base unit</span>
                <select
                  value={baseUnit}
                  onChange={(e) => {
                    setBaseUnit(e.target.value as BaseUnit);
                    setLinkedProduct(null);
                  }}
                  className="w-full rounded-xl border border-rule bg-ivory px-3 py-2.5 text-sm text-ink focus:border-ink focus:outline-none"
                >
                  {ALL_BASE_UNITS.map((u) => (
                    <option key={u} value={u}>
                      {UNIT_LABELS[u]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="space-y-2 rounded-2xl border border-rule bg-ivory p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-ink">Allergens (required check)</span>
                {allergenChoice === 'unset' ? (
                  <span className="text-[11px] font-medium text-saffron">
                    Select allergens or confirm none
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-herb">
                    <Check className="h-3.5 w-3.5 stroke-[2]" />
                    Confirmed
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  aria-pressed={allergenChoice === 'none'}
                  onClick={handleSelectNoAllergens}
                  className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors duration-150 ${
                    allergenChoice === 'none'
                      ? 'bg-herb text-ivory'
                      : 'border border-rule bg-linen text-umber hover:bg-stone hover:text-ink'
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5 stroke-[1.75]" />
                  No allergens
                </button>

                {ALL_ALLERGENS.map((al) => {
                  const active = selectedAllergens.includes(al);
                  return (
                    <button
                      key={al}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleAllergen(al)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize transition-colors duration-150 ${
                        active
                          ? 'bg-saffron text-ivory'
                          : 'border border-rule bg-linen text-umber hover:bg-stone hover:text-ink'
                      }`}
                    >
                      {al}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3 rounded-2xl border border-rule bg-ivory p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-ink">
                    Optional {storeName} price
                  </span>
                  <p className="text-[11px] text-umber">
                    Add pack price now so meal costing updates right away.
                  </p>
                </div>
                {supportsLiveStoreSearch && (
                  <SecondaryButton
                    size="sm"
                    disabled={searchingStore || !name.trim()}
                    onClick={handleSearchStore}
                  >
                    <Store className="h-3.5 w-3.5 stroke-[1.5]" />
                    {searchingStore ? 'Searching…' : `Search ${storeName}`}
                  </SecondaryButton>
                )}
              </div>

              {linkedProduct && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-herb/30 bg-herb-soft px-3 py-2 text-[11px] text-ink">
                  <span className="truncate font-medium">
                    Using {linkedProduct.name} ({formatEur(linkedProduct.priceEur)} /{' '}
                    {linkedProduct.packSize}
                    {linkedProduct.packUnit})
                  </span>
                  <button
                    type="button"
                    onClick={() => setLinkedProduct(null)}
                    className="shrink-0 font-semibold text-umber hover:text-ink"
                  >
                    Clear
                  </button>
                </div>
              )}

              {storeSearchResults.length > 0 && (
                <div className="divide-y divide-rule overflow-hidden rounded-xl border border-rule bg-linen">
                  {storeSearchResults.map((prod) => {
                    const safeThumb = safeExternalUrl(prod.imageUrl);
                    return (
                      <button
                        key={prod.sku}
                        type="button"
                        onClick={() => handlePickStoreProduct(prod)}
                        className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors duration-150 hover:bg-ivory"
                      >
                        {safeThumb && (
                          <img
                            src={safeThumb}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="h-8 w-8 shrink-0 rounded border border-rule bg-white object-contain p-0.5"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium text-ink">{prod.name}</div>
                          <div className="text-[11px] text-umber">
                            {prod.brand}
                            {prod.rawSizeLabel ? ` · ${prod.rawSizeLabel}` : ''}
                          </div>
                        </div>
                        <span className="shrink-0 rounded bg-copper-soft px-2 py-0.5 text-[11px] font-semibold tabular-nums text-copper">
                          {formatEur(prod.priceEur)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {storeSearchDone && storeSearchResults.length === 0 && (
                <p className="text-[11px] text-umber">
                  No matching {storeName} products returned — you can enter a manual pack price below
                  or leave it blank for later.
                </p>
              )}

              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-umber">Pack price (€)</span>
                  <input
                    type="number"
                    step="0.01"
                    min={0.01}
                    max={INGREDIENT_BOUNDS.maxStorePriceEur}
                    value={priceEurText}
                    onChange={(e) => {
                      setPriceEurText(e.target.value);
                      setLinkedProduct(null);
                    }}
                    placeholder="e.g. 2.49"
                    className="w-full rounded-xl border border-rule bg-linen px-3 py-2 text-sm tabular-nums text-ink placeholder:text-ash focus:border-ink focus:outline-none"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-umber">Pack size ({baseUnit})</span>
                  <input
                    type="number"
                    step="any"
                    max={INGREDIENT_BOUNDS.maxPackSize}
                    value={packSizeText}
                    onChange={(e) => {
                      setPackSizeText(e.target.value);
                      setLinkedProduct(null);
                    }}
                    placeholder={baseUnit === 'pcs' ? 'e.g. 6' : 'e.g. 250'}
                    className="w-full rounded-xl border border-rule bg-linen px-3 py-2 text-sm tabular-nums text-ink placeholder:text-ash focus:border-ink focus:outline-none"
                  />
                </label>
              </div>
            </div>

            <details className="rounded-2xl border border-rule bg-ivory px-4 py-3">
              <summary className="cursor-pointer select-none font-semibold text-ink">
                Optional nutrition per 100{baseUnit === 'ml' ? 'ml' : 'g'}
              </summary>
              <p className="mt-1 text-[11px] text-umber">
                Leave blank if unknown (defaults to 0 until linked to a store product in Profile).
              </p>
              <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5">
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-umber">kcal</span>
                  <input
                    type="number"
                    step="any"
                    min={0}
                    max={INGREDIENT_BOUNDS.maxKcalPer100}
                    value={kcalText}
                    onChange={(e) => setKcalText(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-lg border border-rule bg-linen px-2.5 py-1.5 text-xs tabular-nums text-ink placeholder:text-ash focus:border-ink focus:outline-none"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-umber">Protein (g)</span>
                  <input
                    type="number"
                    step="any"
                    min={0}
                    max={INGREDIENT_BOUNDS.maxMacroGPer100}
                    value={proteinText}
                    onChange={(e) => setProteinText(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-lg border border-rule bg-linen px-2.5 py-1.5 text-xs tabular-nums text-ink placeholder:text-ash focus:border-ink focus:outline-none"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-umber">Carbs (g)</span>
                  <input
                    type="number"
                    step="any"
                    min={0}
                    max={INGREDIENT_BOUNDS.maxMacroGPer100}
                    value={carbsText}
                    onChange={(e) => setCarbsText(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-lg border border-rule bg-linen px-2.5 py-1.5 text-xs tabular-nums text-ink placeholder:text-ash focus:border-ink focus:outline-none"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-umber">Fat (g)</span>
                  <input
                    type="number"
                    step="any"
                    min={0}
                    max={INGREDIENT_BOUNDS.maxMacroGPer100}
                    value={fatText}
                    onChange={(e) => setFatText(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-lg border border-rule bg-linen px-2.5 py-1.5 text-xs tabular-nums text-ink placeholder:text-ash focus:border-ink focus:outline-none"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-umber">Fibre (g)</span>
                  <input
                    type="number"
                    step="any"
                    min={0}
                    max={INGREDIENT_BOUNDS.maxMacroGPer100}
                    value={fiberText}
                    onChange={(e) => setFiberText(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-lg border border-rule bg-linen px-2.5 py-1.5 text-xs tabular-nums text-ink placeholder:text-ash focus:border-ink focus:outline-none"
                  />
                </label>
              </div>
            </details>

            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-[11px] text-ash">Saved locally in SQLite</span>
              <PrimaryButton type="submit" size="sm" disabled={!canSaveNew}>
                {submitting ? 'Saving…' : 'Save & link ingredient'}
              </PrimaryButton>
            </div>
          </form>
        )}
      </div>
    </BottomSheet>
  );
}
