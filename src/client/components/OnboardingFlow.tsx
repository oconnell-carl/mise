import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  Flame,
  Minus,
  Plus,
  ShieldAlert,
  Sparkles,
  Store,
  Users,
  UtensilsCrossed,
  Wind,
  Soup,
  Microwave,
  Blend,
} from 'lucide-react';
import {
  ALL_ALLERGENS,
  ALL_APPLIANCES,
  ALL_DIETARY_TAGS,
  FOOD_PRIORITY_OPTIONS,
  type Allergen,
  type Appliance,
  type DietaryTag,
  type HouseholdSettings,
  type NutritionTargets,
  type StoreId,
  type StoreInfo,
} from '../../shared/types.js';
import { formatEur } from '../../shared/units.js';
import { PrimaryButton, SecondaryButton } from './ui/index.js';

interface OnboardingFlowProps {
  initialSettings: HouseholdSettings;
  stores: StoreInfo[];
  canCancel?: boolean;
  onComplete: (settings: HouseholdSettings) => Promise<void>;
  onCompleteWithQuiz?: (settings: HouseholdSettings) => Promise<void>;
  onSkip: () => Promise<void>;
  onCancel?: () => void;
}

const TOTAL_STEPS = 7;
const MIN_BUDGET = 30;
const MAX_BUDGET = 200;

type NutritionPresetId = 'balanced' | 'high-protein' | 'lighter' | 'custom';

const NUTRITION_PRESETS: Array<{
  id: Exclude<NutritionPresetId, 'custom'>;
  label: string;
  subtitle: string;
  targets: Required<NutritionTargets>;
}> = [
  {
    id: 'balanced',
    label: 'Balanced',
    subtitle: 'Everyday family dinners',
    targets: { dailyKcal: 2000, perMealKcal: 600, proteinG: 35, carbsG: 60, fatG: 20 },
  },
  {
    id: 'high-protein',
    label: 'High protein',
    subtitle: 'Lean and filling',
    targets: { dailyKcal: 2200, perMealKcal: 650, proteinG: 45, carbsG: 55, fatG: 18 },
  },
  {
    id: 'lighter',
    label: 'Lighter',
    subtitle: 'Calorie-conscious',
    targets: { dailyKcal: 1650, perMealKcal: 480, proteinG: 32, carbsG: 45, fatG: 15 },
  },
];

const DIET_LABELS: Record<DietaryTag, string> = {
  vegetarian: 'Vegetarian',
  vegan: 'Vegan',
  pescatarian: 'Pescatarian',
  'gluten-free': 'Gluten-free',
  'dairy-free': 'Dairy-free',
  'high-protein': 'High-protein',
  budget: 'Budget-friendly',
};

const ALLERGEN_LABELS: Record<Allergen, string> = {
  gluten: 'Gluten',
  dairy: 'Dairy',
  eggs: 'Eggs',
  fish: 'Fish',
  shellfish: 'Shellfish',
  nuts: 'Tree nuts',
  peanuts: 'Peanuts',
  soy: 'Soy',
  sesame: 'Sesame',
};

const APPLIANCE_META: Record<
  Appliance,
  { label: string; hint: string; Icon: typeof Flame }
> = {
  hob: { label: 'Hob', hint: 'Stovetop & pans', Icon: Flame },
  oven: { label: 'Oven', hint: 'Traybakes & roasts', Icon: UtensilsCrossed },
  'air-fryer': { label: 'Air fryer', hint: 'Crisp & fast', Icon: Wind },
  'slow-cooker': { label: 'Slow cooker', hint: 'Set & forget', Icon: Soup },
  microwave: { label: 'Microwave', hint: 'Quick steam & heat', Icon: Microwave },
  blender: { label: 'Blender', hint: 'Soups & sauces', Icon: Blend },
};

function detectPreset(targets?: NutritionTargets): NutritionPresetId {
  if (!targets) return 'balanced';
  for (const preset of NUTRITION_PRESETS) {
    if (
      targets.dailyKcal === preset.targets.dailyKcal &&
      targets.perMealKcal === preset.targets.perMealKcal &&
      targets.proteinG === preset.targets.proteinG &&
      targets.carbsG === preset.targets.carbsG &&
      targets.fatG === preset.targets.fatG
    ) {
      return preset.id;
    }
  }
  return 'custom';
}

function storeBadge(store: StoreInfo): string {
  if (store.id === 'dunnes' || store.id === 'supervalu') {
    return 'Live storefront prices & nutrition';
  }
  if (store.supportsLiveFetch) {
    return 'Live price check + local EUR fallback';
  }
  return 'Local editable EUR catalogue';
}

export function OnboardingFlow({
  initialSettings,
  stores,
  canCancel = false,
  onComplete,
  onCompleteWithQuiz,
  onSkip,
  onCancel,
}: OnboardingFlowProps) {
  const [step, setStep] = useState(1);

  // Draft household profile
  const [selectedStoreId, setSelectedStoreId] = useState<StoreId>(initialSettings.selectedStoreId);
  const [weeklyBudgetEur, setWeeklyBudgetEur] = useState<number>(() =>
    Math.min(MAX_BUDGET, Math.max(MIN_BUDGET, Math.round(initialSettings.weeklyBudgetEur / 5) * 5))
  );
  const [servings, setServings] = useState<number>(initialSettings.servings);
  const [kidFriendly, setKidFriendly] = useState<boolean>(Boolean(initialSettings.kidFriendly));

  // Nutrition targets
  const [useNutritionTargets, setUseNutritionTargets] = useState<boolean>(
    Boolean(initialSettings.nutritionTargets && Object.keys(initialSettings.nutritionTargets).length > 0)
  );
  const [nutritionPreset, setNutritionPreset] = useState<NutritionPresetId>(() =>
    detectPreset(initialSettings.nutritionTargets)
  );
  const [nutritionTargets, setNutritionTargets] = useState<NutritionTargets>(() => ({
    ...NUTRITION_PRESETS[0]!.targets,
    ...(initialSettings.nutritionTargets ?? {}),
  }));

  // Food priorities, diets, allergens, appliances
  const [foodPriorities, setFoodPriorities] = useState<string[]>(
    initialSettings.foodPriorities ?? []
  );
  const [dietaryPreferences, setDietaryPreferences] = useState<DietaryTag[]>(
    initialSettings.dietaryPreferences
  );
  const [blockedAllergens, setBlockedAllergens] = useState<Allergen[]>(
    initialSettings.blockedAllergens
  );
  const [availableAppliances, setAvailableAppliances] = useState<Appliance[]>(
    initialSettings.availableAppliances.length > 0
      ? initialSettings.availableAppliances
      : [...ALL_APPLIANCES]
  );

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const selectedStore = useMemo(
    () => stores.find((s) => s.id === selectedStoreId) ?? stores[0],
    [stores, selectedStoreId]
  );

  const budgetPercent = ((weeklyBudgetEur - MIN_BUDGET) / (MAX_BUDGET - MIN_BUDGET)) * 100;

  const togglePriority = (id: string) => {
    setFoodPriorities((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleDiet = (tag: DietaryTag) => {
    setDietaryPreferences((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
    );
  };

  const toggleAllergen = (al: Allergen) => {
    setBlockedAllergens((prev) =>
      prev.includes(al) ? prev.filter((item) => item !== al) : [...prev, al]
    );
  };

  const toggleAppliance = (app: Appliance) => {
    setAvailableAppliances((prev) =>
      prev.includes(app) ? prev.filter((item) => item !== app) : [...prev, app]
    );
  };

  const handleSelectPreset = (presetId: NutritionPresetId) => {
    setNutritionPreset(presetId);
    if (presetId !== 'custom') {
      const found = NUTRITION_PRESETS.find((p) => p.id === presetId);
      if (found) setNutritionTargets({ ...found.targets });
    }
  };

  const handleNutritionField = (field: keyof NutritionTargets, raw: string) => {
    setNutritionPreset('custom');
    const trimmed = raw.trim();
    if (!trimmed) {
      setNutritionTargets((prev) => ({ ...prev, [field]: undefined }));
      return;
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed) && parsed >= 0) {
      setNutritionTargets((prev) => ({ ...prev, [field]: Math.round(parsed) }));
    }
  };

  const handleBack = () => {
    setSubmitError(null);
    if (step > 1) {
      setStep((s) => s - 1);
    } else if (canCancel && onCancel) {
      onCancel();
    }
  };

  const handleSkipClick = async () => {
    if (submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await onSkip();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not skip onboarding.');
      setSubmitting(false);
    }
  };

  const buildFinalSettings = (): HouseholdSettings => ({
    selectedStoreId,
    weeklyBudgetEur,
    servings,
    kidFriendly,
    nutritionTargets: useNutritionTargets ? nutritionTargets : undefined,
    foodPriorities,
    dietaryPreferences,
    blockedAllergens,
    availableAppliances:
      availableAppliances.length > 0 ? availableAppliances : [...ALL_APPLIANCES],
    onboardingCompleted: true,
  });

  const handlePrimaryAction = async () => {
    setSubmitError(null);
    if (step < TOTAL_STEPS) {
      setStep((s) => s + 1);
      return;
    }

    setSubmitting(true);
    try {
      await onComplete(buildFinalSettings());
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Could not generate a 7-day plan with these settings. Try adjusting your budget or filters.'
      );
      setSubmitting(false);
    }
  };

  const handleQuizAction = async () => {
    if (!onCompleteWithQuiz || submitting) return;
    setSubmitError(null);
    setSubmitting(true);
    try {
      await onCompleteWithQuiz(buildFinalSettings());
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Could not save your settings. Please try again.'
      );
      setSubmitting(false);
    }
  };

  const priorityLabelById = useMemo(
    () => new Map<string, string>(FOOD_PRIORITY_OPTIONS.map((o) => [o.id, o.label])),
    []
  );

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-linen text-ink">
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pb-8 pt-5 sm:pt-7">
        {/* Top Progress Header */}
        <header className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleBack}
            disabled={step === 1 && !canCancel}
            aria-label={step === 1 && canCancel ? 'Close setup' : 'Previous step'}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-rule bg-ivory text-ink shadow-[var(--shadow-card)] transition-colors duration-150 ${
              step === 1 && !canCancel
                ? 'pointer-events-none opacity-0'
                : 'hover:bg-stone active:scale-95'
            }`}
          >
            <ChevronLeft className="h-5 w-5 stroke-[1.75]" />
          </button>

          <div
            className="flex flex-1 items-center gap-1.5"
            role="progressbar"
            aria-valuemin={1}
            aria-valuemax={TOTAL_STEPS}
            aria-valuenow={step}
            aria-label={`Onboarding step ${step} of ${TOTAL_STEPS}`}
          >
            {Array.from({ length: TOTAL_STEPS }, (_, idx) => {
              const filled = idx < step;
              return (
                <span
                  key={idx}
                  className={`h-1.5 flex-1 rounded-full transition-colors duration-200 ${
                    filled ? 'bg-copper' : 'bg-rule'
                  }`}
                />
              );
            })}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="font-mono text-xs tabular-nums text-ash">
              {step}/{TOTAL_STEPS}
            </span>
            <button
              type="button"
              onClick={handleSkipClick}
              disabled={submitting}
              className="rounded-lg px-1.5 py-1 text-xs font-medium text-umber transition-colors duration-150 hover:text-ink disabled:opacity-50"
            >
              Skip
            </button>
          </div>
        </header>

        {/* Step Content */}
        <div className="mt-6 flex-1">
          {/* STEP 1: Choose your supermarket */}
          {step === 1 && (
            <div className="space-y-6">
              <div className="space-y-1.5">
                <h1 className="font-display text-3xl font-medium leading-tight tracking-tight text-ink">
                  Choose your supermarket
                </h1>
                <p className="text-sm leading-relaxed text-umber">
                  We&apos;ll price your weekly plan and shopping list in EUR using your local Irish store.
                </p>
              </div>

              <div className="space-y-2.5">
                {stores.map((store) => {
                  const selected = store.id === selectedStoreId;
                  return (
                    <button
                      key={store.id}
                      type="button"
                      onClick={() => setSelectedStoreId(store.id)}
                      className={`flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-4 text-left transition-colors duration-150 ${
                        selected
                          ? 'border-ink bg-ink text-ivory shadow-[var(--shadow-raised)]'
                          : 'border-rule bg-ivory text-ink shadow-[var(--shadow-card)] hover:border-ink/30'
                      }`}
                    >
                      <div className="flex items-center gap-3.5">
                        <div
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                            selected ? 'bg-copper text-ivory' : 'border border-rule bg-linen text-umber'
                          }`}
                        >
                          <Store className="h-5 w-5 stroke-[1.5]" />
                        </div>
                        <div>
                          <div className="text-sm font-semibold">{store.name}</div>
                          <div
                            className={`text-xs ${
                              selected ? 'text-ivory/75' : 'text-umber'
                            }`}
                          >
                            {storeBadge(store)}
                          </div>
                        </div>
                      </div>

                      <div
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors duration-150 ${
                          selected
                            ? 'border-copper bg-copper text-ivory'
                            : 'border-rule bg-transparent'
                        }`}
                      >
                        {selected && <Check className="h-3 w-3 stroke-[2.75]" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 2: Set your budget & household */}
          {step === 2 && (
            <div className="space-y-6">
              <div className="space-y-1.5">
                <h1 className="font-display text-3xl font-medium leading-tight tracking-tight text-ink">
                  Set your budget
                </h1>
                <p className="text-sm leading-relaxed text-umber">
                  Slide to set your weekly grocery cap.
                </p>
              </div>

              {/* Clean editorial budget figure */}
              <div className="rounded-2xl border border-rule bg-ivory px-5 py-7 text-center shadow-[var(--shadow-card)]">
                <div className="flex items-start justify-center font-display font-medium tracking-tight text-ink">
                  <span className="mr-1 mt-1.5 text-2xl text-copper">€</span>
                  <span className="text-6xl leading-none tabular-nums">{weeklyBudgetEur}</span>
                </div>
                <span className="mt-2 block text-xs font-medium text-umber">per week</span>

                {/* Copper budget slider */}
                <div className="mt-6 space-y-2 px-1">
                  <input
                    type="range"
                    aria-label="Weekly grocery budget in EUR"
                    min={MIN_BUDGET}
                    max={MAX_BUDGET}
                    step={5}
                    value={weeklyBudgetEur}
                    onChange={(e) => setWeeklyBudgetEur(Number(e.target.value))}
                    className="mise-budget-slider w-full"
                    style={{
                      background: `linear-gradient(to right, var(--mise-copper) 0%, var(--mise-copper) ${budgetPercent}%, var(--mise-rule) ${budgetPercent}%, var(--mise-rule) 100%)`,
                    }}
                  />
                  <div className="flex items-center justify-between text-xs tabular-nums text-ash">
                    <span>€{MIN_BUDGET}</span>
                    <span>€{MAX_BUDGET}</span>
                  </div>
                </div>
              </div>

              {/* Household Card: Cooking for + Kid-friendly toggle */}
              <div className="rounded-2xl border border-rule bg-ivory p-4 shadow-[var(--shadow-card)]">
                <div className="flex items-center justify-between gap-3 pb-3.5">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-copper-soft text-copper">
                      <Users className="h-5 w-5 stroke-[1.5]" />
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-ink">Cooking for</div>
                      <div className="text-xs text-umber">
                        {servings} {servings === 1 ? 'person' : 'people'}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      aria-label="Decrease servings"
                      onClick={() => setServings((s) => Math.max(1, s - 1))}
                      disabled={servings <= 1}
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-rule bg-linen text-ink transition-colors duration-150 hover:bg-stone disabled:opacity-40"
                    >
                      <Minus className="h-4 w-4 stroke-[1.75]" />
                    </button>
                    <span className="w-6 text-center text-base font-semibold tabular-nums text-ink">
                      {servings}
                    </span>
                    <button
                      type="button"
                      aria-label="Increase servings"
                      onClick={() => setServings((s) => Math.min(12, s + 1))}
                      disabled={servings >= 12}
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-rule bg-linen text-ink transition-colors duration-150 hover:bg-stone disabled:opacity-40"
                    >
                      <Plus className="h-4 w-4 stroke-[1.75]" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-rule pt-3.5">
                  <span className="text-sm font-medium text-ink">
                    Show kid-friendly dinners
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={kidFriendly}
                    aria-label="Show kid-friendly dinners"
                    onClick={() => setKidFriendly((v) => !v)}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-150 ${
                      kidFriendly ? 'bg-copper' : 'bg-rule'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-ivory shadow-[var(--shadow-card)] transition-transform duration-150 ${
                        kidFriendly ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: Nutritional & macro targets */}
          {step === 3 && (
            <div className="space-y-5">
              <div className="space-y-1.5">
                <h1 className="font-display text-3xl font-medium leading-tight tracking-tight text-ink">
                  Nutrition targets
                </h1>
                <p className="text-sm leading-relaxed text-umber">
                  Optionally guide your meal plan toward calorie and macro goals, or keep it flexible.
                </p>
              </div>

              {/* Flexible toggle */}
              <div className="flex items-center justify-between rounded-2xl border border-rule bg-ivory px-4 py-3.5 shadow-[var(--shadow-card)]">
                <div>
                  <div className="text-sm font-semibold text-ink">
                    Track nutrition &amp; macros
                  </div>
                  <div className="text-xs text-umber">
                    {useNutritionTargets
                      ? 'Planner ranks dinners closer to your targets'
                      : 'Flexible — no calorie or macro targets applied'}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={useNutritionTargets}
                  aria-label="Track nutrition and macros"
                  onClick={() => setUseNutritionTargets((v) => !v)}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-150 ${
                    useNutritionTargets ? 'bg-copper' : 'bg-rule'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-ivory shadow-[var(--shadow-card)] transition-transform duration-150 ${
                      useNutritionTargets ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {useNutritionTargets && (
                <>
                  {/* Goal Presets */}
                  <div className="grid grid-cols-2 gap-2.5">
                    {NUTRITION_PRESETS.map((preset) => {
                      const active = nutritionPreset === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handleSelectPreset(preset.id)}
                          className={`rounded-xl border px-3.5 py-3 text-left transition-colors duration-150 ${
                            active
                              ? 'border-ink bg-ink text-ivory'
                              : 'border-rule bg-ivory text-ink shadow-[var(--shadow-card)] hover:border-ink/30'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-semibold">{preset.label}</span>
                            {active && (
                              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-copper text-ivory">
                                <Check className="h-2.5 w-2.5 stroke-[2.75]" />
                              </span>
                            )}
                          </div>
                          <div
                            className={`mt-0.5 text-xs ${
                              active ? 'text-ivory/75' : 'text-umber'
                            }`}
                          >
                            {preset.subtitle}
                          </div>
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      onClick={() => handleSelectPreset('custom')}
                      className={`rounded-xl border px-3.5 py-3 text-left transition-colors duration-150 ${
                        nutritionPreset === 'custom'
                          ? 'border-ink bg-ink text-ivory'
                          : 'border-rule bg-ivory text-ink shadow-[var(--shadow-card)] hover:border-ink/30'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold">Custom</span>
                        {nutritionPreset === 'custom' && (
                          <span className="flex h-4 w-4 items-center justify-center rounded-full bg-copper text-ivory">
                            <Check className="h-2.5 w-2.5 stroke-[2.75]" />
                          </span>
                        )}
                      </div>
                      <div
                        className={`mt-0.5 text-xs ${
                          nutritionPreset === 'custom' ? 'text-ivory/75' : 'text-umber'
                        }`}
                      >
                        Your exact numbers
                      </div>
                    </button>
                  </div>

                  {/* Target Inputs */}
                  <div className="space-y-3 rounded-2xl border border-rule bg-ivory p-4 shadow-[var(--shadow-card)]">
                    <div className="grid grid-cols-2 gap-3">
                      <label className="space-y-1 text-xs">
                        <span className="font-medium text-umber">Per-meal kcal</span>
                        <input
                          type="number"
                          min={150}
                          max={2500}
                          step={25}
                          value={nutritionTargets.perMealKcal ?? ''}
                          onChange={(e) => handleNutritionField('perMealKcal', e.target.value)}
                          placeholder="600"
                          className="w-full rounded-lg border border-rule bg-linen px-3 py-2 text-sm font-semibold tabular-nums text-ink focus:border-ink focus:outline-none"
                        />
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="font-medium text-umber">Daily kcal</span>
                        <input
                          type="number"
                          min={800}
                          max={6000}
                          step={50}
                          value={nutritionTargets.dailyKcal ?? ''}
                          onChange={(e) => handleNutritionField('dailyKcal', e.target.value)}
                          placeholder="2000"
                          className="w-full rounded-lg border border-rule bg-linen px-3 py-2 text-sm font-semibold tabular-nums text-ink focus:border-ink focus:outline-none"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5 pt-1">
                      <label className="space-y-1 text-xs">
                        <span className="font-medium text-umber">Protein (g)</span>
                        <input
                          type="number"
                          min={0}
                          max={400}
                          value={nutritionTargets.proteinG ?? ''}
                          onChange={(e) => handleNutritionField('proteinG', e.target.value)}
                          placeholder="35"
                          className="w-full rounded-lg border border-rule bg-linen px-3 py-2 text-sm font-semibold tabular-nums text-ink focus:border-ink focus:outline-none"
                        />
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="font-medium text-umber">Carbs (g)</span>
                        <input
                          type="number"
                          min={0}
                          max={600}
                          value={nutritionTargets.carbsG ?? ''}
                          onChange={(e) => handleNutritionField('carbsG', e.target.value)}
                          placeholder="60"
                          className="w-full rounded-lg border border-rule bg-linen px-3 py-2 text-sm font-semibold tabular-nums text-ink focus:border-ink focus:outline-none"
                        />
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="font-medium text-umber">Fat (g)</span>
                        <input
                          type="number"
                          min={0}
                          max={300}
                          value={nutritionTargets.fatG ?? ''}
                          onChange={(e) => handleNutritionField('fatG', e.target.value)}
                          placeholder="20"
                          className="w-full rounded-lg border border-rule bg-linen px-3 py-2 text-sm font-semibold tabular-nums text-ink focus:border-ink focus:outline-none"
                        />
                      </label>
                    </div>
                    <p className="text-xs text-ash">
                      Per-serving dinner macro targets. Never overrides your weekly budget cap or allergy rules.
                    </p>
                  </div>
                </>
              )}
            </div>
          )}

          {/* STEP 4: What are you into? */}
          {step === 4 && (
            <div className="space-y-6">
              <div className="space-y-1.5">
                <h1 className="font-display text-3xl font-medium leading-tight tracking-tight text-ink">
                  What are you into?
                </h1>
                <p className="text-sm leading-relaxed text-umber">
                  Select the preferences that shape your meal plans.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {FOOD_PRIORITY_OPTIONS.map((opt) => {
                  const selected = foodPriorities.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => togglePriority(opt.id)}
                      className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm font-medium transition-colors duration-150 active:scale-[0.98] ${
                        selected
                          ? 'border-ink bg-ink text-ivory'
                          : 'border-rule bg-ivory text-ink shadow-[var(--shadow-card)] hover:border-ink/30'
                      }`}
                    >
                      {selected && (
                        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-copper-light text-ink">
                          <Check className="h-2.5 w-2.5 stroke-[2.75]" />
                        </span>
                      )}
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 5: Diets & allergies */}
          {step === 5 && (
            <div className="space-y-6">
              <div className="space-y-1.5">
                <h1 className="font-display text-3xl font-medium leading-tight tracking-tight text-ink">
                  Diets &amp; allergies
                </h1>
                <p className="text-sm leading-relaxed text-umber">
                  Set any dietary requirements or allergens that must never appear in your plan.
                </p>
              </div>

              {/* Dietary preferences */}
              <div className="space-y-2.5">
                <h2 className="text-xs font-medium text-umber">Dietary preferences</h2>
                <div className="flex flex-wrap gap-2">
                  {ALL_DIETARY_TAGS.map((tag) => {
                    const selected = dietaryPreferences.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleDiet(tag)}
                        className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-medium transition-colors duration-150 ${
                          selected
                            ? 'border-ink bg-ink text-ivory'
                            : 'border-rule bg-ivory text-ink shadow-[var(--shadow-card)] hover:border-ink/30'
                        }`}
                      >
                        {selected && (
                          <span className="flex h-4 w-4 items-center justify-center rounded-full bg-copper-light text-ink">
                            <Check className="h-2.5 w-2.5 stroke-[2.75]" />
                          </span>
                        )}
                        {DIET_LABELS[tag]}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Blocked allergens */}
              <div className="space-y-3 rounded-2xl border border-rule bg-ivory p-4 shadow-[var(--shadow-card)]">
                <div className="flex items-start gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-danger-soft text-danger">
                    <ShieldAlert className="h-4 w-4 stroke-[1.75]" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-ink">Blocked allergens</h2>
                    <p className="text-xs text-umber">
                      Strictly excluded from every generated meal plan and swap — never silently included.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  {ALL_ALLERGENS.map((al) => {
                    const blocked = blockedAllergens.includes(al);
                    return (
                      <button
                        key={al}
                        type="button"
                        aria-pressed={blocked}
                        onClick={() => toggleAllergen(al)}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition-colors duration-150 ${
                          blocked
                            ? 'border-danger bg-danger text-ivory'
                            : 'border-rule bg-linen text-ink hover:bg-stone'
                        }`}
                      >
                        {blocked && <Check className="h-3 w-3 stroke-[2.75]" />}
                        {blocked ? `No ${ALLERGEN_LABELS[al]}` : ALLERGEN_LABELS[al]}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* STEP 6: What's in your kitchen? */}
          {step === 6 && (
            <div className="space-y-6">
              <div className="space-y-1.5">
                <h1 className="font-display text-3xl font-medium leading-tight tracking-tight text-ink">
                  What&apos;s in your kitchen?
                </h1>
                <p className="text-sm leading-relaxed text-umber">
                  Select what you have, or what you&apos;d like to cook with.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {ALL_APPLIANCES.map((app) => {
                  const active = availableAppliances.includes(app);
                  const { label, hint, Icon } = APPLIANCE_META[app];
                  return (
                    <button
                      key={app}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleAppliance(app)}
                      className={`relative flex flex-col items-center justify-center rounded-2xl border px-4 py-5 text-center transition-[border-color,background-color,box-shadow] duration-150 active:scale-[0.98] ${
                        active
                          ? 'border-copper bg-ivory shadow-[var(--shadow-raised)]'
                          : 'border-rule bg-ivory/75 text-umber hover:border-ink/25 hover:bg-ivory'
                      }`}
                    >
                      <div
                        className={`flex h-12 w-12 items-center justify-center rounded-xl transition-colors duration-150 ${
                          active
                            ? 'bg-copper-soft text-copper'
                            : 'bg-stone text-ash'
                        }`}
                      >
                        <Icon className="h-6 w-6 stroke-[1.5]" />
                      </div>

                      <span
                        className={`mt-3 inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
                          active
                            ? 'bg-ink text-ivory'
                            : 'bg-stone text-umber'
                        }`}
                      >
                        {active && <Check className="h-3 w-3 stroke-[2.5] text-copper-light" />}
                        {label}
                      </span>

                      <span className="mt-1.5 text-xs text-ash">{hint}</span>
                    </button>
                  );
                })}
              </div>

              {availableAppliances.length === 0 && (
                <p className="text-center text-xs text-umber">
                  No appliances selected — all appliances will be enabled by default.
                </p>
              )}
            </div>
          )}

          {/* STEP 7: Ready to cook (Summary) */}
          {step === 7 && (
            <div className="space-y-5">
              <div className="space-y-1.5">
                <h1 className="font-display text-3xl font-medium leading-tight tracking-tight text-ink">
                  Ready to cook
                </h1>
                <p className="text-sm leading-relaxed text-umber">
                  Review your household profile below. Tap any row to adjust before building your first 7-day plan.
                </p>
              </div>

              {submitError && (
                <div className="flex items-start gap-2.5 rounded-xl border border-danger/25 bg-danger-soft p-3.5 text-xs text-danger">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.75] text-danger" />
                  <span>{submitError}</span>
                </div>
              )}

              <div className="divide-y divide-rule rounded-2xl border border-rule bg-ivory shadow-[var(--shadow-card)]">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors duration-150 first:rounded-t-2xl hover:bg-linen/70"
                >
                  <span className="text-xs font-medium text-umber">Supermarket</span>
                  <span className="text-sm font-semibold text-ink">
                    {selectedStore?.name ?? selectedStoreId}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors duration-150 hover:bg-linen/70"
                >
                  <span className="text-xs font-medium text-umber">Budget &amp; household</span>
                  <span className="text-right text-sm font-semibold tabular-nums text-ink">
                    {formatEur(weeklyBudgetEur)}/wk · {servings}{' '}
                    {servings === 1 ? 'person' : 'people'}
                    {kidFriendly ? ' · Kid-friendly' : ''}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors duration-150 hover:bg-linen/70"
                >
                  <span className="text-xs font-medium text-umber">Nutrition targets</span>
                  <span className="text-right text-sm font-semibold tabular-nums text-ink">
                    {useNutritionTargets
                      ? [
                          nutritionTargets.perMealKcal
                            ? `${nutritionTargets.perMealKcal} kcal/meal`
                            : null,
                          nutritionTargets.proteinG ? `${nutritionTargets.proteinG}g P` : null,
                          nutritionTargets.carbsG ? `${nutritionTargets.carbsG}g C` : null,
                          nutritionTargets.fatG ? `${nutritionTargets.fatG}g F` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'Flexible'
                      : 'Flexible'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setStep(4)}
                  className="flex w-full items-start justify-between gap-3 px-4 py-3.5 text-left transition-colors duration-150 hover:bg-linen/70"
                >
                  <span className="shrink-0 text-xs font-medium text-umber">Priorities</span>
                  <span className="text-right text-xs font-medium text-ink">
                    {foodPriorities.length > 0
                      ? foodPriorities.map((id) => priorityLabelById.get(id) ?? id).join(', ')
                      : 'Open to anything'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setStep(5)}
                  className="flex w-full items-start justify-between gap-3 px-4 py-3.5 text-left transition-colors duration-150 hover:bg-linen/70"
                >
                  <span className="shrink-0 text-xs font-medium text-umber">
                    Diets &amp; allergies
                  </span>
                  <span className="text-right text-xs font-medium text-ink">
                    {dietaryPreferences.length === 0 && blockedAllergens.length === 0
                      ? 'None'
                      : [
                          ...dietaryPreferences.map((d) => DIET_LABELS[d]),
                          ...blockedAllergens.map((a) => `No ${ALLERGEN_LABELS[a]}`),
                        ].join(' · ')}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setStep(6)}
                  className="flex w-full items-start justify-between gap-3 px-4 py-3.5 text-left transition-colors duration-150 last:rounded-b-2xl hover:bg-linen/70"
                >
                  <span className="shrink-0 text-xs font-medium text-umber">Kitchen</span>
                  <span className="text-right text-xs font-medium text-ink">
                    {(availableAppliances.length > 0 ? availableAppliances : ALL_APPLIANCES)
                      .map((a) => APPLIANCE_META[a].label)
                      .join(', ')}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="mt-8 space-y-2.5 pt-2">
          <PrimaryButton
            size="lg"
            disabled={submitting}
            onClick={handlePrimaryAction}
            className="w-full"
          >
            {step === TOTAL_STEPS
              ? submitting
                ? 'Building your 7-day plan…'
                : 'Build my 7-day plan'
              : 'Continue'}
          </PrimaryButton>

          {step === TOTAL_STEPS && onCompleteWithQuiz && (
            <SecondaryButton
              size="lg"
              disabled={submitting}
              onClick={handleQuizAction}
              className="w-full"
            >
              <Sparkles className="h-4 w-4 stroke-[1.75]" />
              Pick my dinners with the Weekly Quiz
            </SecondaryButton>
          )}
        </div>
      </div>
    </div>
  );
}
