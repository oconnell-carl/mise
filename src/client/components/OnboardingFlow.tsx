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
  Zap,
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

interface OnboardingFlowProps {
  initialSettings: HouseholdSettings;
  stores: StoreInfo[];
  canCancel?: boolean;
  onComplete: (settings: HouseholdSettings) => Promise<void>;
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
    label: 'High Protein',
    subtitle: 'Lean & filling',
    targets: { dailyKcal: 2200, perMealKcal: 650, proteinG: 45, carbsG: 55, fatG: 18 },
  },
  {
    id: 'lighter',
    label: 'Lighter',
    subtitle: 'Calorie-conscious',
    targets: { dailyKcal: 1650, perMealKcal: 480, proteinG: 32, carbsG: 45, fatG: 15 },
  },
];

const DIET_LABELS: Record<DietaryTag, { label: string; emoji: string }> = {
  vegetarian: { label: 'Vegetarian', emoji: '🥬' },
  vegan: { label: 'Vegan', emoji: '🌱' },
  pescatarian: { label: 'Pescatarian', emoji: '🐟' },
  'gluten-free': { label: 'Gluten-free', emoji: '🌾' },
  'dairy-free': { label: 'Dairy-free', emoji: '🥛' },
  'high-protein': { label: 'High-protein', emoji: '💪' },
  budget: { label: 'Budget-friendly', emoji: '💶' },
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

  const handlePrimaryAction = async () => {
    setSubmitError(null);
    if (step < TOTAL_STEPS) {
      setStep((s) => s + 1);
      return;
    }

    setSubmitting(true);
    try {
      const finalSettings: HouseholdSettings = {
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
      };
      await onComplete(finalSettings);
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Could not generate a 7-day plan with these settings. Try adjusting your budget or filters.'
      );
      setSubmitting(false);
    }
  };

  const priorityLabelById = useMemo(
    () => new Map<string, string>(FOOD_PRIORITY_OPTIONS.map((o) => [o.id, `${o.emoji} ${o.label}`])),
    []
  );

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[#F6F6F1] text-[#14301E]">
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pb-8 pt-5 sm:pt-7">
        {/* Whipp-style Top Header: circular white back button + 7-segment forest-green bar + counter + skip */}
        <header className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleBack}
            disabled={step === 1 && !canCancel}
            aria-label={step === 1 && canCancel ? 'Close setup' : 'Previous step'}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-white text-[#14301E] shadow-[0_2px_10px_rgba(20,48,30,0.06)] transition ${
              step === 1 && !canCancel
                ? 'pointer-events-none opacity-0'
                : 'hover:bg-[#EFEFE8] active:scale-95'
            }`}
          >
            <ChevronLeft className="h-5 w-5 stroke-[2.25]" />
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
                    filled ? 'bg-[#14301E]' : 'bg-[#DFE1D8]'
                  }`}
                />
              );
            })}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="text-xs font-medium tabular-nums text-[#5C675E]">
              {step}/{TOTAL_STEPS}
            </span>
            <button
              type="button"
              onClick={handleSkipClick}
              disabled={submitting}
              className="rounded-lg px-1.5 py-1 text-xs font-medium text-[#5C675E] transition hover:text-[#14301E] disabled:opacity-50"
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
                <h1 className="text-[28px] font-bold leading-tight tracking-tight text-[#14301E]">
                  Choose your supermarket
                </h1>
                <p className="text-sm leading-relaxed text-[#5C675E]">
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
                      className={`flex w-full items-center justify-between gap-3 rounded-3xl px-4 py-4 text-left transition ${
                        selected
                          ? 'bg-[#14301E] text-white shadow-[0_8px_24px_rgba(20,48,30,0.16)]'
                          : 'bg-white text-[#14301E] shadow-[0_2px_10px_rgba(20,48,30,0.05)] hover:bg-[#FCFBF8]'
                      }`}
                    >
                      <div className="flex items-center gap-3.5">
                        <div
                          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                            selected ? 'bg-[#D8F94A] text-[#14301E]' : 'bg-[#F2F3EC] text-[#14301E]'
                          }`}
                        >
                          <Store className="h-5 w-5" />
                        </div>
                        <div>
                          <div className="text-base font-semibold">{store.name}</div>
                          <div
                            className={`text-xs ${
                              selected ? 'text-[#C8D6C9]' : 'text-[#5C675E]'
                            }`}
                          >
                            {storeBadge(store)}
                          </div>
                        </div>
                      </div>

                      <div
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition ${
                          selected
                            ? 'border-[#D8F94A] bg-[#D8F94A] text-[#14301E]'
                            : 'border-[#D5D8CE] bg-transparent'
                        }`}
                      >
                        {selected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 2: Set your budget & household (matching Whipp budget.png) */}
          {step === 2 && (
            <div className="space-y-6">
              <div className="space-y-1.5">
                <h1 className="text-[28px] font-bold leading-tight tracking-tight text-[#14301E]">
                  Set your budget
                </h1>
                <p className="text-sm leading-relaxed text-[#5C675E]">
                  Slide to set your weekly grocery cap.
                </p>
              </div>

              {/* Large centered €80 with soft radial lime glow */}
              <div className="relative flex flex-col items-center justify-center py-6">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute h-52 w-52 rounded-full"
                  style={{
                    background:
                      'radial-gradient(circle, rgba(216,249,74,0.72) 0%, rgba(216,249,74,0.28) 45%, rgba(216,249,74,0) 72%)',
                  }}
                />
                <div className="relative flex items-start justify-center font-bold tracking-tight text-[#14301E]">
                  <span className="mt-2 mr-1 text-3xl">€</span>
                  <span className="text-[68px] leading-none tabular-nums">{weeklyBudgetEur}</span>
                </div>
                <span className="relative mt-2 text-sm font-medium text-[#3E5243]">per week</span>
              </div>

              {/* Custom lime slider */}
              <div className="space-y-2.5 px-1">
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
                    background: `linear-gradient(to right, #A8E62E 0%, #D8F94A ${budgetPercent}%, #E2E4DC ${budgetPercent}%, #E2E4DC 100%)`,
                  }}
                />
                <div className="flex items-center justify-between text-xs font-medium text-[#5C675E]">
                  <span>€{MIN_BUDGET}</span>
                  <span>€{MAX_BUDGET}</span>
                </div>
              </div>

              {/* White Household Card: Cooking for + Kid-friendly toggle */}
              <div className="rounded-3xl bg-white p-4 shadow-[0_2px_12px_rgba(20,48,30,0.06)]">
                <div className="flex items-center justify-between gap-3 pb-3.5">
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#D8F94A] text-[#14301E]">
                      <Users className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-[#14301E]">Cooking for</div>
                      <div className="text-xs text-[#5C675E]">
                        {servings} {servings === 1 ? 'person' : 'people'}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      aria-label="Decrease servings"
                      onClick={() => setServings((s) => Math.max(1, s - 1))}
                      disabled={servings <= 1}
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F2F3EC] text-[#14301E] transition hover:bg-[#E7E9DF] disabled:opacity-40"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="w-5 text-center text-base font-bold tabular-nums text-[#14301E]">
                      {servings}
                    </span>
                    <button
                      type="button"
                      aria-label="Increase servings"
                      onClick={() => setServings((s) => Math.min(12, s + 1))}
                      disabled={servings >= 12}
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F2F3EC] text-[#14301E] transition hover:bg-[#E7E9DF] disabled:opacity-40"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-[#F0F1EB] pt-3.5">
                  <span className="text-sm font-medium text-[#14301E]">
                    Show kid-friendly dinners
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={kidFriendly}
                    aria-label="Show kid-friendly dinners"
                    onClick={() => setKidFriendly((v) => !v)}
                    className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                      kidFriendly ? 'bg-[#14301E]' : 'bg-[#D9DCD2]'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full shadow-sm transition-transform ${
                        kidFriendly
                          ? 'translate-x-6 bg-[#D8F94A]'
                          : 'translate-x-1 bg-white'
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
                <h1 className="text-[28px] font-bold leading-tight tracking-tight text-[#14301E]">
                  Nutrition targets
                </h1>
                <p className="text-sm leading-relaxed text-[#5C675E]">
                  Optionally guide your meal plan toward calorie and macro goals, or keep it flexible.
                </p>
              </div>

              {/* Flexible toggle */}
              <div className="flex items-center justify-between rounded-3xl bg-white px-4 py-3.5 shadow-[0_2px_10px_rgba(20,48,30,0.05)]">
                <div>
                  <div className="text-sm font-semibold text-[#14301E]">
                    Track nutrition &amp; macros
                  </div>
                  <div className="text-xs text-[#5C675E]">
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
                  className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                    useNutritionTargets ? 'bg-[#14301E]' : 'bg-[#D9DCD2]'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full shadow-sm transition-transform ${
                      useNutritionTargets
                        ? 'translate-x-6 bg-[#D8F94A]'
                        : 'translate-x-1 bg-white'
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
                          className={`rounded-2xl px-3.5 py-3 text-left transition ${
                            active
                              ? 'bg-[#14301E] text-white shadow-sm'
                              : 'bg-white text-[#14301E] shadow-[0_2px_8px_rgba(20,48,30,0.05)] hover:bg-[#FCFBF8]'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-semibold">{preset.label}</span>
                            {active && (
                              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#D8F94A] text-[#14301E]">
                                <Check className="h-3 w-3 stroke-[3]" />
                              </span>
                            )}
                          </div>
                          <div
                            className={`mt-0.5 text-[11px] ${
                              active ? 'text-[#C8D6C9]' : 'text-[#5C675E]'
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
                      className={`rounded-2xl px-3.5 py-3 text-left transition ${
                        nutritionPreset === 'custom'
                          ? 'bg-[#14301E] text-white shadow-sm'
                          : 'bg-white text-[#14301E] shadow-[0_2px_8px_rgba(20,48,30,0.05)] hover:bg-[#FCFBF8]'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold">Custom</span>
                        {nutritionPreset === 'custom' && (
                          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#D8F94A] text-[#14301E]">
                            <Check className="h-3 w-3 stroke-[3]" />
                          </span>
                        )}
                      </div>
                      <div
                        className={`mt-0.5 text-[11px] ${
                          nutritionPreset === 'custom' ? 'text-[#C8D6C9]' : 'text-[#5C675E]'
                        }`}
                      >
                        Your exact numbers
                      </div>
                    </button>
                  </div>

                  {/* Target Inputs */}
                  <div className="rounded-3xl bg-white p-4 shadow-[0_2px_10px_rgba(20,48,30,0.05)] space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <label className="space-y-1 text-xs">
                        <span className="font-medium text-[#5C675E]">Per-meal kcal</span>
                        <input
                          type="number"
                          min={150}
                          max={2500}
                          step={25}
                          value={nutritionTargets.perMealKcal ?? ''}
                          onChange={(e) => handleNutritionField('perMealKcal', e.target.value)}
                          placeholder="600"
                          className="w-full rounded-xl border border-[#E2E4DC] bg-[#F6F6F1] px-3 py-2 text-sm font-semibold text-[#14301E] focus:border-[#14301E] focus:outline-none"
                        />
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="font-medium text-[#5C675E]">Daily kcal</span>
                        <input
                          type="number"
                          min={800}
                          max={6000}
                          step={50}
                          value={nutritionTargets.dailyKcal ?? ''}
                          onChange={(e) => handleNutritionField('dailyKcal', e.target.value)}
                          placeholder="2000"
                          className="w-full rounded-xl border border-[#E2E4DC] bg-[#F6F6F1] px-3 py-2 text-sm font-semibold text-[#14301E] focus:border-[#14301E] focus:outline-none"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5 pt-1">
                      <label className="space-y-1 text-xs">
                        <span className="font-medium text-[#5C675E]">Protein (g)</span>
                        <input
                          type="number"
                          min={0}
                          max={400}
                          value={nutritionTargets.proteinG ?? ''}
                          onChange={(e) => handleNutritionField('proteinG', e.target.value)}
                          placeholder="35"
                          className="w-full rounded-xl border border-[#E2E4DC] bg-[#F6F6F1] px-3 py-2 text-sm font-semibold text-[#14301E] focus:border-[#14301E] focus:outline-none"
                        />
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="font-medium text-[#5C675E]">Carbs (g)</span>
                        <input
                          type="number"
                          min={0}
                          max={600}
                          value={nutritionTargets.carbsG ?? ''}
                          onChange={(e) => handleNutritionField('carbsG', e.target.value)}
                          placeholder="60"
                          className="w-full rounded-xl border border-[#E2E4DC] bg-[#F6F6F1] px-3 py-2 text-sm font-semibold text-[#14301E] focus:border-[#14301E] focus:outline-none"
                        />
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="font-medium text-[#5C675E]">Fat (g)</span>
                        <input
                          type="number"
                          min={0}
                          max={300}
                          value={nutritionTargets.fatG ?? ''}
                          onChange={(e) => handleNutritionField('fatG', e.target.value)}
                          placeholder="20"
                          className="w-full rounded-xl border border-[#E2E4DC] bg-[#F6F6F1] px-3 py-2 text-sm font-semibold text-[#14301E] focus:border-[#14301E] focus:outline-none"
                        />
                      </label>
                    </div>
                    <p className="text-[11px] text-[#5C675E]">
                      Per-serving dinner macro targets. Never overrides your weekly budget cap or allergy rules.
                    </p>
                  </div>
                </>
              )}
            </div>
          )}

          {/* STEP 4: What are you into? (matching Whipp priorities.png) */}
          {step === 4 && (
            <div className="space-y-6">
              <div className="space-y-1.5">
                <h1 className="text-[28px] font-bold leading-tight tracking-tight text-[#14301E]">
                  What are you into?
                </h1>
                <p className="text-sm leading-relaxed text-[#5C675E]">
                  Select the preferences that shape your meal plans.
                </p>
              </div>

              <div className="flex flex-wrap gap-2.5">
                {FOOD_PRIORITY_OPTIONS.map((opt) => {
                  const selected = foodPriorities.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => togglePriority(opt.id)}
                      className={`inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-medium transition active:scale-[0.98] ${
                        selected
                          ? 'bg-[#14301E] text-white shadow-[0_4px_14px_rgba(20,48,30,0.18)]'
                          : 'bg-white text-[#14301E] shadow-[0_2px_8px_rgba(20,48,30,0.05)] hover:bg-[#FCFBF8]'
                      }`}
                    >
                      {selected ? (
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#D8F94A] text-[#14301E]">
                          <Check className="h-3 w-3 stroke-[3]" />
                        </span>
                      ) : (
                        <span className="text-base leading-none" aria-hidden="true">
                          {opt.emoji}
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
                <h1 className="text-[28px] font-bold leading-tight tracking-tight text-[#14301E]">
                  Diets &amp; allergies
                </h1>
                <p className="text-sm leading-relaxed text-[#5C675E]">
                  Set any dietary requirements or allergens that must never appear in your plan.
                </p>
              </div>

              {/* Dietary preferences */}
              <div className="space-y-2.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#5C675E]">
                  Dietary preferences
                </h2>
                <div className="flex flex-wrap gap-2">
                  {ALL_DIETARY_TAGS.map((tag) => {
                    const selected = dietaryPreferences.includes(tag);
                    const meta = DIET_LABELS[tag];
                    return (
                      <button
                        key={tag}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleDiet(tag)}
                        className={`inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-sm font-medium transition ${
                          selected
                            ? 'bg-[#14301E] text-white shadow-sm'
                            : 'bg-white text-[#14301E] shadow-[0_2px_8px_rgba(20,48,30,0.05)] hover:bg-[#FCFBF8]'
                        }`}
                      >
                        {selected ? (
                          <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#D8F94A] text-[#14301E]">
                            <Check className="h-2.5 w-2.5 stroke-[3]" />
                          </span>
                        ) : (
                          <span aria-hidden="true">{meta.emoji}</span>
                        )}
                        {meta.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Blocked allergens */}
              <div className="space-y-3 rounded-3xl bg-white p-4 shadow-[0_2px_12px_rgba(20,48,30,0.06)]">
                <div className="flex items-start gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-700">
                    <ShieldAlert className="h-4 w-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-[#14301E]">Blocked allergens</h2>
                    <p className="text-xs text-[#5C675E]">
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
                        className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold transition ${
                          blocked
                            ? 'bg-red-700 text-white shadow-sm'
                            : 'bg-[#F4F5EF] text-[#14301E] hover:bg-[#EAECE3]'
                        }`}
                      >
                        {blocked && <Check className="h-3 w-3 stroke-[3]" />}
                        {blocked ? `No ${ALLERGEN_LABELS[al]}` : ALLERGEN_LABELS[al]}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* STEP 6: What's in your kitchen? (inspired by Whipp kitchen.png) */}
          {step === 6 && (
            <div className="space-y-6">
              <div className="space-y-1.5">
                <h1 className="text-[28px] font-bold leading-tight tracking-tight text-[#14301E]">
                  What&apos;s in your kitchen?
                </h1>
                <p className="text-sm leading-relaxed text-[#5C675E]">
                  Tap what you have, or what you&apos;d like to cook with.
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
                      className={`relative flex flex-col items-center justify-center rounded-3xl px-4 py-5 text-center transition active:scale-[0.98] ${
                        active
                          ? 'bg-white ring-2 ring-[#14301E] shadow-[0_0_26px_rgba(216,249,74,0.65)]'
                          : 'bg-white/80 text-[#5C675E] shadow-[0_2px_10px_rgba(20,48,30,0.04)] hover:bg-white'
                      }`}
                    >
                      <div
                        className={`flex h-14 w-14 items-center justify-center rounded-2xl transition ${
                          active
                            ? 'bg-[#D8F94A] text-[#14301E]'
                            : 'bg-[#F0F1EB] text-[#7A847C]'
                        }`}
                      >
                        <Icon className="h-7 w-7 stroke-[1.9]" />
                      </div>

                      <span
                        className={`mt-3 inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold transition ${
                          active
                            ? 'bg-[#14301E] text-white'
                            : 'bg-[#F0F1EB] text-[#5C675E]'
                        }`}
                      >
                        {active && <Check className="h-3 w-3 stroke-[3] text-[#D8F94A]" />}
                        {label}
                      </span>

                      <span className="mt-1.5 text-[11px] text-[#5C675E]">{hint}</span>
                    </button>
                  );
                })}
              </div>

              {availableAppliances.length === 0 && (
                <p className="text-center text-xs text-[#5C675E]">
                  No appliances selected — all appliances will be enabled by default.
                </p>
              )}
            </div>
          )}

          {/* STEP 7: Ready to cook (Summary) */}
          {step === 7 && (
            <div className="space-y-5">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-[#D8F94A] px-3 py-1 text-xs font-semibold text-[#14301E]">
                  <Sparkles className="h-3.5 w-3.5" />
                  All set
                </div>
                <h1 className="text-[28px] font-bold leading-tight tracking-tight text-[#14301E]">
                  Ready to cook!
                </h1>
                <p className="text-sm leading-relaxed text-[#5C675E]">
                  Review your household profile below. Tap any row to adjust before we build your first 7-day plan.
                </p>
              </div>

              {submitError && (
                <div className="flex items-start gap-2.5 rounded-2xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{submitError}</span>
                </div>
              )}

              <div className="divide-y divide-[#F0F1EB] rounded-3xl bg-white shadow-[0_2px_14px_rgba(20,48,30,0.06)]">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-[#FAFBF7] first:rounded-t-3xl"
                >
                  <span className="text-xs font-medium text-[#5C675E]">Supermarket</span>
                  <span className="text-sm font-semibold text-[#14301E]">
                    {selectedStore?.name ?? selectedStoreId}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-[#FAFBF7]"
                >
                  <span className="text-xs font-medium text-[#5C675E]">Budget &amp; household</span>
                  <span className="text-right text-sm font-semibold text-[#14301E]">
                    {formatEur(weeklyBudgetEur)}/wk · {servings}{' '}
                    {servings === 1 ? 'person' : 'people'}
                    {kidFriendly ? ' · Kid-friendly' : ''}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-[#FAFBF7]"
                >
                  <span className="text-xs font-medium text-[#5C675E]">Nutrition targets</span>
                  <span className="text-right text-sm font-semibold text-[#14301E]">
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
                  className="flex w-full items-start justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-[#FAFBF7]"
                >
                  <span className="shrink-0 text-xs font-medium text-[#5C675E]">Priorities</span>
                  <span className="text-right text-xs font-semibold text-[#14301E]">
                    {foodPriorities.length > 0
                      ? foodPriorities.map((id) => priorityLabelById.get(id) ?? id).join(', ')
                      : 'Open to anything'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setStep(5)}
                  className="flex w-full items-start justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-[#FAFBF7]"
                >
                  <span className="shrink-0 text-xs font-medium text-[#5C675E]">
                    Diets &amp; allergies
                  </span>
                  <span className="text-right text-xs font-semibold text-[#14301E]">
                    {dietaryPreferences.length === 0 && blockedAllergens.length === 0
                      ? 'None'
                      : [
                          ...dietaryPreferences.map((d) => DIET_LABELS[d].label),
                          ...blockedAllergens.map((a) => `No ${ALLERGEN_LABELS[a]}`),
                        ].join(' · ')}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setStep(6)}
                  className="flex w-full items-start justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-[#FAFBF7] last:rounded-b-3xl"
                >
                  <span className="shrink-0 text-xs font-medium text-[#5C675E]">Kitchen</span>
                  <span className="text-right text-xs font-semibold text-[#14301E]">
                    {(availableAppliances.length > 0 ? availableAppliances : ALL_APPLIANCES)
                      .map((a) => APPLIANCE_META[a].label)
                      .join(', ')}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Bottom Floating Electric-Lime CTA */}
        <div className="mt-8 pt-2">
          <button
            type="button"
            disabled={submitting}
            onClick={handlePrimaryAction}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-[#D8F94A] px-6 py-4 text-base font-semibold text-[#14301E] shadow-[0_8px_24px_rgba(216,249,74,0.5)] transition hover:bg-[#cef234] active:scale-[0.99] disabled:opacity-60"
          >
            {step === TOTAL_STEPS ? (
              <>
                <Zap className="h-4 w-4 fill-[#14301E]" />
                {submitting ? 'Building your 7-day plan…' : 'Build my 7-day plan'}
              </>
            ) : (
              'Continue'
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
