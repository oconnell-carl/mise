import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Flame,
  Lock,
  Minus,
  Plus,
  RotateCcw,
  Sparkles,
  Undo2,
  Wand2,
  X,
} from 'lucide-react';
import type {
  HouseholdSettings,
  MealPlan,
  MealPlanDay,
  Recipe,
  RecipeMetrics,
} from '../../shared/types.js';
import {
  QUIZ_CRAVINGS,
  autoAssignDays,
  autoFillRemainingDays,
  buildQuizDeck,
  canPickWithinBudget,
  type QuizCravingId,
} from '../../shared/weeklyQuiz.js';
import { formatEur, round2, scaleQuantity } from '../../shared/units.js';
import { getRecipeFallbackEmoji, safeExternalUrl } from '../recipeDisplay.js';
import { RecipeThumbnail } from './RecipeThumbnail.js';
import { buildWeekDays, deriveRecipePills } from './WeeklyPlanView.js';

interface WeeklyQuizFlowProps {
  weekStart: string;
  weekRangeLabel: string;
  settings: HouseholdSettings;
  recipes: Recipe[];
  metricsByRecipeId: Record<string, RecipeMetrics>;
  existingPlan: MealPlan | null;
  onUpdateSettings: (patch: { weeklyBudgetEur: number; servings: number }) => Promise<void>;
  onSavePlan: (days: MealPlanDay[]) => Promise<void>;
  onClose: () => void;
}

type QuizStage = 1 | 2 | 3;

interface DeckHistoryEntry {
  action: 'pick' | 'skip';
  recipeId: string;
}

const MIN_BUDGET = 30;
const MAX_BUDGET = 200;

export function WeeklyQuizFlow({
  weekStart,
  weekRangeLabel,
  settings,
  recipes,
  metricsByRecipeId,
  existingPlan,
  onUpdateSettings,
  onSavePlan,
  onClose,
}: WeeklyQuizFlowProps) {
  const recipesById = useMemo(() => new Map(recipes.map((r) => [r.id, r])), [recipes]);
  const weekDays = useMemo(() => buildWeekDays(weekStart), [weekStart]);

  const preLockedDays = useMemo(() => {
    const blocked = new Set(settings.blockedAllergens);
    const availableAppliances = new Set(settings.availableAppliances);
    const requiredDiets = settings.dietaryPreferences;

    return (existingPlan?.days ?? []).filter((d) => {
      if (!d.locked || d.dayIndex < 0 || d.dayIndex > 6) return false;
      const recipe = recipesById.get(d.recipeId);
      const metrics = metricsByRecipeId[d.recipeId];
      if (!recipe || !metrics) return false;
      if (metrics.allergens.some((a) => blocked.has(a))) return false;
      if (requiredDiets.length > 0) {
        const tags = new Set(recipe.dietaryTags);
        if (!requiredDiets.every((diet) => tags.has(diet))) return false;
      }
      if (availableAppliances.size > 0 && recipe.appliances.length > 0) {
        if (!recipe.appliances.every((app) => availableAppliances.has(app))) return false;
      }
      return true;
    });
  }, [existingPlan, recipesById, metricsByRecipeId, settings]);

  // Stage 1 state
  const [stage, setStage] = useState<QuizStage>(1);
  const [keepLockedDays, setKeepLockedDays] = useState(preLockedDays.length > 0 && preLockedDays.length < 7);
  const [selectedCravings, setSelectedCravings] = useState<QuizCravingId[]>([]);
  const [draftBudget, setDraftBudget] = useState<number>(settings.weeklyBudgetEur);
  const [draftServings, setDraftServings] = useState<number>(settings.servings);
  const [applyingSetup, setApplyingSetup] = useState(false);

  // Stage 2 state
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  const [skippedIds, setSkippedIds] = useState<string[]>([]);
  const [history, setHistory] = useState<DeckHistoryEntry[]>([]);
  const [showIngredients, setShowIngredients] = useState(false);
  const [stageError, setStageError] = useState<string | null>(null);

  // Stage 3 state
  const [arrangedDays, setArrangedDays] = useState<MealPlanDay[]>([]);
  const [swapSourceDay, setSwapSourceDay] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const activeLockedDays = useMemo(
    () => (keepLockedDays ? preLockedDays : []),
    [keepLockedDays, preLockedDays]
  );

  const targetPickCount = Math.max(0, 7 - activeLockedDays.length);

  // Compute locked cost accurately for each locked day's serving count
  const lockedCostEur = useMemo(() => {
    let sum = 0;
    for (const d of activeLockedDays) {
      const m = metricsByRecipeId[d.recipeId];
      if (!m) continue;
      if (d.servings === m.servings) {
        sum += m.totalCostEur;
      } else {
        sum += m.costPerServingEur * d.servings;
      }
    }
    return round2(sum);
  }, [activeLockedDays, metricsByRecipeId]);

  const effectiveBudget = stage === 1 ? draftBudget : settings.weeklyBudgetEur;
  const effectiveSettings = useMemo<HouseholdSettings>(
    () => ({
      ...settings,
      weeklyBudgetEur: effectiveBudget,
      servings: stage === 1 ? draftServings : settings.servings,
    }),
    [settings, effectiveBudget, draftServings, stage]
  );

  const lockedRecipeIds = useMemo(
    () => new Set(activeLockedDays.map((d) => d.recipeId)),
    [activeLockedDays]
  );

  // Full eligible deck (without excluding skipped or picked, used for cheapest cost & auto-fill)
  const fullEligibleDeck = useMemo(
    () => buildQuizDeck(recipes, effectiveSettings, selectedCravings, metricsByRecipeId),
    [recipes, effectiveSettings, selectedCravings, metricsByRecipeId]
  );

  const cheapestEligibleCost = useMemo(() => {
    if (fullEligibleDeck.length === 0) return 0;
    return Math.min(...fullEligibleDeck.map((item) => item.metrics.totalCostEur));
  }, [fullEligibleDeck]);

  // Active deck for browsing in Stage 2 (excludes locked and already picked/skipped)
  const pickedSet = useMemo(() => new Set(pickedIds), [pickedIds]);
  const skippedSet = useMemo(() => new Set(skippedIds), [skippedIds]);

  const availableDeck = useMemo(
    () =>
      fullEligibleDeck.filter(
        (item) =>
          !pickedSet.has(item.recipe.id) &&
          !skippedSet.has(item.recipe.id) &&
          !lockedRecipeIds.has(item.recipe.id)
      ),
    [fullEligibleDeck, pickedSet, skippedSet, lockedRecipeIds]
  );

  const currentCard = availableDeck[0] ?? null;

  const pickedRecipes = useMemo(
    () =>
      pickedIds
        .map((id) => recipesById.get(id))
        .filter((r): r is Recipe => r !== undefined),
    [pickedIds, recipesById]
  );

  const pickedCostEur = useMemo(
    () =>
      round2(
        pickedIds.reduce((sum, id) => sum + (metricsByRecipeId[id]?.totalCostEur ?? 0), 0)
      ),
    [pickedIds, metricsByRecipeId]
  );

  const runningTotalCost = round2(lockedCostEur + pickedCostEur);
  const remainingSlots = Math.max(0, targetPickCount - pickedIds.length);
  const remainingBudgetEur = round2(Math.max(0, effectiveBudget - runningTotalCost));
  const remainingPerMeal = remainingSlots > 0 ? round2(remainingBudgetEur / remainingSlots) : 0;

  const currentCardBudgetCheck = useMemo(() => {
    if (!currentCard) return null;
    return canPickWithinBudget(
      runningTotalCost,
      currentCard.metrics.totalCostEur,
      Math.max(0, remainingSlots - 1),
      cheapestEligibleCost,
      effectiveBudget
    );
  }, [currentCard, runningTotalCost, remainingSlots, cheapestEligibleCost, effectiveBudget]);

  // Minimum cost needed to finish Stage 1 setup (scaled if servings changed inline)
  const draftServingsScale =
    stage === 1 && settings.servings > 0 ? draftServings / settings.servings : 1;
  const minFeasibleWeekCost = useMemo(
    () => round2(lockedCostEur + targetPickCount * cheapestEligibleCost * draftServingsScale),
    [lockedCostEur, targetPickCount, cheapestEligibleCost, draftServingsScale]
  );
  const setupFeasible =
    fullEligibleDeck.length > 0 &&
    targetPickCount > 0 &&
    minFeasibleWeekCost <= effectiveBudget + 0.001;

  const toggleCraving = (id: QuizCravingId) => {
    setSelectedCravings((prev) => {
      if (prev.includes(id)) return prev.filter((c) => c !== id);
      if (prev.length >= 3) return [...prev.slice(1), id];
      return [...prev, id];
    });
  };

  const enterStage3 = useCallback(
    (finalPicked: Recipe[]) => {
      const days = autoAssignDays(finalPicked, activeLockedDays, settings.servings);
      setArrangedDays(days);
      setSwapSourceDay(null);
      setStageError(null);
      setStage(3);
    },
    [activeLockedDays, settings.servings]
  );

  const handleStartPicking = async () => {
    setStageError(null);
    if (draftBudget !== settings.weeklyBudgetEur || draftServings !== settings.servings) {
      setApplyingSetup(true);
      try {
        await onUpdateSettings({
          weeklyBudgetEur: draftBudget,
          servings: draftServings,
        });
      } catch (err) {
        setStageError(err instanceof Error ? err.message : 'Could not save budget/servings.');
        setApplyingSetup(false);
        return;
      }
      setApplyingSetup(false);
    }

    setPickedIds([]);
    setSkippedIds([]);
    setHistory([]);
    setShowIngredients(false);
    setStage(2);
  };

  const handlePickCurrent = useCallback(() => {
    if (!currentCard || !currentCardBudgetCheck?.allowed) return;
    setStageError(null);
    const nextPickedIds = [...pickedIds, currentCard.recipe.id];
    setPickedIds(nextPickedIds);
    setHistory((prev) => [...prev, { action: 'pick', recipeId: currentCard.recipe.id }]);
    setShowIngredients(false);

    if (nextPickedIds.length >= targetPickCount) {
      const nextRecipes = nextPickedIds
        .map((id) => recipesById.get(id))
        .filter((r): r is Recipe => r !== undefined);
      enterStage3(nextRecipes);
    }
  }, [currentCard, currentCardBudgetCheck, pickedIds, targetPickCount, recipesById, enterStage3]);

  const handleSkipCurrent = useCallback(() => {
    if (!currentCard) return;
    setStageError(null);
    setSkippedIds((prev) => [...prev, currentCard.recipe.id]);
    setHistory((prev) => [...prev, { action: 'skip', recipeId: currentCard.recipe.id }]);
    setShowIngredients(false);
  }, [currentCard]);

  const handleUndo = useCallback(() => {
    if (history.length === 0) return;
    setStageError(null);
    const last = history[history.length - 1]!;
    setHistory((prev) => prev.slice(0, -1));
    if (last.action === 'pick') {
      setPickedIds((prev) => prev.filter((id) => id !== last.recipeId));
    } else {
      setSkippedIds((prev) => prev.filter((id) => id !== last.recipeId));
    }
    setShowIngredients(false);
  }, [history]);

  const handleAutoFillRest = () => {
    setStageError(null);
    const result = autoFillRemainingDays(
      pickedRecipes,
      fullEligibleDeck,
      remainingSlots,
      runningTotalCost,
      effectiveBudget,
      lockedRecipeIds
    );
    if (!result.ok) {
      setStageError(result.reason);
      return;
    }
    setPickedIds(result.filledRecipes.map((r) => r.id));
    enterStage3(result.filledRecipes);
  };

  const handleReviewSkipped = () => {
    setSkippedIds([]);
    setStageError(null);
  };

  // Keyboard shortcuts for Stage 2
  useEffect(() => {
    if (stage !== 2) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleSkipCurrent();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handlePickCurrent();
      } else if (e.key === 'z' || e.key === 'Z') {
        e.preventDefault();
        handleUndo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stage, handleSkipCurrent, handlePickCurrent, handleUndo]);

  const handleTapDayForSwap = (dayIndex: number) => {
    const day = arrangedDays.find((d) => d.dayIndex === dayIndex);
    if (!day || day.locked) return;

    if (swapSourceDay === null) {
      setSwapSourceDay(dayIndex);
      return;
    }
    if (swapSourceDay === dayIndex) {
      setSwapSourceDay(null);
      return;
    }

    setArrangedDays((prev) => {
      const source = prev.find((d) => d.dayIndex === swapSourceDay);
      const dest = prev.find((d) => d.dayIndex === dayIndex);
      if (!source || !dest || source.locked || dest.locked) return prev;
      return prev.map((d) => {
        if (d.dayIndex === swapSourceDay) {
          return { ...d, recipeId: dest.recipeId, servings: dest.servings };
        }
        if (d.dayIndex === dayIndex) {
          return { ...d, recipeId: source.recipeId, servings: source.servings };
        }
        return d;
      });
    });
    setSwapSourceDay(null);
  };

  const arrangedStats = useMemo(() => {
    let totalCost = 0;
    let totalKcal = 0;
    let totalProtein = 0;
    let count = 0;

    for (const d of arrangedDays) {
      const m = metricsByRecipeId[d.recipeId];
      if (!m) continue;
      totalCost += d.servings === m.servings ? m.totalCostEur : m.costPerServingEur * d.servings;
      totalKcal += m.nutritionPerServing.kcal;
      totalProtein += m.nutritionPerServing.proteinG;
      count++;
    }

    return {
      totalCostEur: round2(totalCost),
      headroomEur: round2(settings.weeklyBudgetEur - totalCost),
      avgKcal: count > 0 ? Math.round(totalKcal / count) : 0,
      avgProteinG: count > 0 ? Math.round(totalProtein / count) : 0,
    };
  }, [arrangedDays, metricsByRecipeId, settings.weeklyBudgetEur]);

  const handleBackToPicker = () => {
    setStageError(null);
    if (pickedIds.length >= targetPickCount && pickedIds.length > 0) {
      const lastPickedId = pickedIds[pickedIds.length - 1]!;
      setPickedIds((prev) => prev.slice(0, -1));
      setHistory((prev) => {
        const idx = [...prev].reverse().findIndex((h) => h.action === 'pick' && h.recipeId === lastPickedId);
        if (idx === -1) return prev;
        const removeAt = prev.length - 1 - idx;
        return [...prev.slice(0, removeAt), ...prev.slice(removeAt + 1)];
      });
    }
    setStage(2);
  };

  const handleLockInWeek = async () => {
    if (arrangedDays.length !== 7) return;
    setSaving(true);
    setStageError(null);
    try {
      await onSavePlan(arrangedDays);
    } catch (err) {
      setStageError(err instanceof Error ? err.message : 'Could not save your weekly plan.');
      setSaving(false);
    }
  };

  const stageLabel =
    stage === 1
      ? 'Step 1 of 3 · Cravings & setup'
      : stage === 2
        ? 'Step 2 of 3 · Pick dinners'
        : 'Step 3 of 3 · Arrange Mon–Sun';

  const budgetSliderPct = Math.min(
    100,
    Math.max(0, ((draftBudget - MIN_BUDGET) / (MAX_BUDGET - MIN_BUDGET)) * 100)
  );

  const cravingLabelById = useMemo(
    () => new Map(QUIZ_CRAVINGS.map((c) => [c.id, c])),
    []
  );

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-[#F7F6F2] text-[#14301E]"
      role="dialog"
      aria-modal="true"
      aria-label="What's for Dinner weekly quiz"
    >
      {/* Top Sticky Header */}
      <header className="sticky top-0 z-20 border-b border-[#E5E6DC] bg-[#14301E] px-4 py-3.5 text-white shadow-sm">
        <div className="mx-auto max-w-xl space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                if (stage === 1) {
                  onClose();
                } else if (stage === 2) {
                  setStage(1);
                } else {
                  handleBackToPicker();
                }
              }}
              aria-label={stage === 1 ? 'Close quiz' : 'Back'}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
            >
              {stage === 1 ? <X className="h-4 w-4" /> : <ArrowLeft className="h-4 w-4" />}
            </button>

            <div className="text-center">
              <div className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#D8F94A]">
                {stageLabel}
              </div>
              <div className="text-xs font-medium text-white/75">{weekRangeLabel}</div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close weekly dinner quiz"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* 3-stage progress bar */}
          <div className="grid grid-cols-3 gap-1.5">
            {[1, 2, 3].map((stepNum) => (
              <div
                key={stepNum}
                className={`h-1.5 rounded-full transition-colors ${
                  stepNum <= stage ? 'bg-[#D8F94A]' : 'bg-white/15'
                }`}
              />
            ))}
          </div>

          {/* Stage 2 Live Progress & Budget Meter */}
          {stage === 2 && (
            <div className="rounded-2xl bg-white/10 px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-white tabular-nums">
                  {pickedIds.length} / {targetPickCount} dinners picked
                </span>
                <span className="font-bold text-[#D8F94A] tabular-nums">
                  {formatEur(runningTotalCost)} / {formatEur(effectiveBudget)}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full bg-[#D8F94A] transition-all duration-300"
                  style={{
                    width: `${Math.min(100, Math.round((runningTotalCost / Math.max(1, effectiveBudget)) * 100))}%`,
                  }}
                />
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[11px] text-white/75">
                <span>
                  {activeLockedDays.length > 0
                    ? `Includes ${activeLockedDays.length} locked (${formatEur(lockedCostEur)})`
                    : `${formatEur(remainingBudgetEur)} left in weekly cap`}
                </span>
                {remainingSlots > 0 && (
                  <span className="font-semibold text-white/95 tabular-nums">
                    ~{formatEur(remainingPerMeal)}/dinner left
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Main Content */}
      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col px-4 py-5 pb-10">
        {stageError && (
          <div
            role="alert"
            className="mb-4 flex items-start gap-2.5 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <span>{stageError}</span>
          </div>
        )}

        {/* STAGE 1 — Cravings & Setup */}
        {stage === 1 && (
          <div className="flex flex-1 flex-col justify-between space-y-6">
            <div className="space-y-6">
              <div>
                <h1 className="text-2xl font-extrabold tracking-tight text-[#14301E]">
                  What are you craving this week?
                </h1>
                <p className="mt-1 text-sm text-[#6B7268]">
                  Tap up to 3 vibes and we&apos;ll curate an allergen-safe deck under your budget.
                </p>
              </div>

              {/* Locked days notice */}
              {preLockedDays.length > 0 && (
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#E5E6DC] bg-white px-4 py-3 shadow-[0_2px_10px_rgba(20,48,30,0.04)]">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#ECF9B8] text-[#14301E]">
                      <Lock className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="text-xs font-bold text-[#14301E]">
                        {preLockedDays.length} {preLockedDays.length === 1 ? 'day is' : 'days are'} locked on this week
                      </div>
                      <div className="text-[11px] text-[#6B7268]">
                        {keepLockedDays
                          ? `Keeping locked meals — pick ${targetPickCount} more ${targetPickCount === 1 ? 'dinner' : 'dinners'}`
                          : 'Picking all 7 dinners fresh'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setKeepLockedDays((v) => !v)}
                    className={`rounded-full px-3 py-1.5 text-xs font-bold transition ${
                      keepLockedDays
                        ? 'bg-[#14301E] text-white'
                        : 'bg-[#ECEAE2] text-[#14301E] hover:bg-[#e1ded3]'
                    }`}
                  >
                    {keepLockedDays ? 'Keep locked' : 'Pick all 7'}
                  </button>
                </div>
              )}

              {/* Craving chips */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#6B7268]">
                    This week&apos;s vibes
                  </span>
                  <span className="text-xs font-semibold text-[#6B7268] tabular-nums">
                    {selectedCravings.length} / 3 selected
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {QUIZ_CRAVINGS.map((craving) => {
                    const active = selectedCravings.includes(craving.id);
                    return (
                      <button
                        key={craving.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleCraving(craving.id)}
                        className={`flex items-start gap-3 rounded-2xl border p-3.5 text-left transition ${
                          active
                            ? 'border-[#14301E] bg-[#14301E] text-white shadow-sm'
                            : 'border-[#E5E6DC] bg-white text-[#14301E] hover:border-[#14301E]/35'
                        }`}
                      >
                        <span className="text-xl leading-none" aria-hidden="true">
                          {craving.emoji}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold leading-snug">{craving.label}</div>
                          <div
                            className={`mt-0.5 text-[11px] ${
                              active ? 'text-white/75' : 'text-[#6B7268]'
                            }`}
                          >
                            {craving.hint}
                          </div>
                        </div>
                        {active && (
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#D8F94A] text-[#14301E]">
                            <Check className="h-3 w-3 stroke-[3]" />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Inline Budget & Servings Tweak */}
              <section className="space-y-4 rounded-3xl border border-[#E5E6DC] bg-white p-4 shadow-[0_2px_10px_rgba(20,48,30,0.04)]">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-[#6B7268]">
                      Weekly budget cap
                    </div>
                    <div className="mt-0.5 flex items-baseline gap-2">
                      <span className="text-2xl font-extrabold text-[#14301E] tabular-nums">
                        {formatEur(draftBudget)}
                      </span>
                      <span className="text-xs text-[#6B7268] tabular-nums">
                        ~{formatEur(draftBudget / 7)}/dinner
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="Decrease weekly budget"
                      onClick={() => setDraftBudget((b) => Math.max(MIN_BUDGET, b - 5))}
                      className="flex h-9 w-9 items-center justify-center rounded-full border border-[#E5E6DC] bg-[#F7F6F2] text-[#14301E] transition hover:bg-[#ECEAE2]"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="Increase weekly budget"
                      onClick={() => setDraftBudget((b) => Math.min(MAX_BUDGET, b + 5))}
                      className="flex h-9 w-9 items-center justify-center rounded-full border border-[#E5E6DC] bg-[#F7F6F2] text-[#14301E] transition hover:bg-[#ECEAE2]"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <input
                  type="range"
                  aria-label="Weekly budget in euros"
                  min={MIN_BUDGET}
                  max={MAX_BUDGET}
                  step={5}
                  value={draftBudget}
                  onChange={(e) => setDraftBudget(Number(e.target.value))}
                  className="mise-budget-slider w-full cursor-pointer"
                  style={{
                    background: `linear-gradient(to right, #14301E 0%, #14301E ${budgetSliderPct}%, #E5E6DC ${budgetSliderPct}%, #E5E6DC 100%)`,
                  }}
                />

                <div className="flex items-center justify-between border-t border-[#ECEAE2] pt-3">
                  <div>
                    <div className="text-sm font-bold text-[#14301E]">Servings per dinner</div>
                    <div className="text-[11px] text-[#6B7268]">
                      {fullEligibleDeck.length} eligible allergen-safe recipes ready
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label="Decrease servings"
                      onClick={() => setDraftServings((s) => Math.max(1, s - 1))}
                      className="flex h-9 w-9 items-center justify-center rounded-full border border-[#E5E6DC] bg-[#F7F6F2] text-[#14301E] transition hover:bg-[#ECEAE2]"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="w-7 text-center text-base font-extrabold text-[#14301E] tabular-nums">
                      {draftServings}
                    </span>
                    <button
                      type="button"
                      aria-label="Increase servings"
                      onClick={() => setDraftServings((s) => Math.min(12, s + 1))}
                      className="flex h-9 w-9 items-center justify-center rounded-full border border-[#E5E6DC] bg-[#F7F6F2] text-[#14301E] transition hover:bg-[#ECEAE2]"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {!setupFeasible && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900">
                    {targetPickCount === 0
                      ? 'All 7 days are currently locked. Switch to "Pick all 7" above to choose a fresh week.'
                      : fullEligibleDeck.length === 0
                        ? 'No recipes match your current allergen, dietary, and appliance filters.'
                        : `Your budget cap (${formatEur(effectiveBudget)}) is below the minimum possible week cost (${formatEur(minFeasibleWeekCost)}). Raise the budget cap or lower servings to continue.`}
                  </div>
                )}
              </section>
            </div>

            <button
              type="button"
              disabled={!setupFeasible || applyingSetup}
              onClick={handleStartPicking}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-[#D8F94A] px-6 py-4 text-base font-bold text-[#14301E] shadow-[0_8px_24px_rgba(216,249,74,0.45)] transition hover:bg-[#cef238] active:scale-[0.99] disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              {applyingSetup
                ? 'Updating budget & servings…'
                : `Pick ${targetPickCount} ${targetPickCount === 1 ? 'dinner' : 'dinners'}`}
            </button>
          </div>
        )}

        {/* STAGE 2 — Interactive Dinner Picker (Curated Card Deck) */}
        {stage === 2 && (
          <div className="flex flex-1 flex-col justify-between space-y-4">
            {currentCard ? (
              <>
                <article className="overflow-hidden rounded-3xl border border-[#E5E6DC] bg-white shadow-[0_10px_30px_rgba(20,48,30,0.08)]">
                  {/* Large appetizing hero photo */}
                  <div className="relative h-56 w-full overflow-hidden bg-gradient-to-br from-[#EAF3D8] via-[#E1ECD1] to-[#D4E4C3] sm:h-64">
                    {safeExternalUrl(currentCard.recipe.imageUrl) ? (
                      <img
                        src={safeExternalUrl(currentCard.recipe.imageUrl)!}
                        alt={currentCard.recipe.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-6xl">
                        {getRecipeFallbackEmoji(currentCard.recipe)}
                      </div>
                    )}
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/55 to-transparent" />

                    {/* Top-left matched craving badges */}
                    <div className="absolute left-3.5 top-3.5 flex flex-wrap gap-1.5">
                      {currentCard.matchedCravings.slice(0, 2).map((cid) => {
                        const meta = cravingLabelById.get(cid);
                        if (!meta) return null;
                        return (
                          <span
                            key={cid}
                            className="inline-flex items-center gap-1 rounded-full bg-[#14301E]/90 px-2.5 py-1 text-[11px] font-bold text-[#D8F94A] backdrop-blur-sm"
                          >
                            <span aria-hidden="true">{meta.emoji}</span>
                            {meta.shortLabel}
                          </span>
                        );
                      })}
                    </div>

                    {/* Top-right cook time pill */}
                    <span className="absolute right-3.5 top-3.5 inline-flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-1 text-xs font-bold text-[#14301E] shadow-xs">
                      <Clock className="h-3.5 w-3.5 text-[#2D6A3E]" />
                      {currentCard.recipe.prepMin + currentCard.recipe.cookMin} min
                    </span>

                    {/* Bottom-left household cost callout */}
                    <div className="absolute bottom-3 left-3.5 right-3.5 flex items-end justify-between gap-2 text-white">
                      <div className="flex flex-wrap gap-1.5">
                        {deriveRecipePills(currentCard.recipe, currentCard.metrics).map((pill) => (
                          <span
                            key={pill}
                            className="rounded-full bg-[#ECF9B8]/95 px-2.5 py-0.5 text-[11px] font-bold text-[#14301E]"
                          >
                            {pill}
                          </span>
                        ))}
                      </div>
                      <span className="rounded-full bg-[#D8F94A] px-3 py-1 text-sm font-extrabold text-[#14301E] shadow-sm tabular-nums">
                        {formatEur(currentCard.metrics.totalCostEur)}
                      </span>
                    </div>
                  </div>

                  {/* Card Body */}
                  <div className="space-y-3.5 p-5">
                    <div>
                      <h2 className="text-xl font-extrabold leading-snug text-[#14301E]">
                        {currentCard.recipe.title}
                      </h2>
                      {currentCard.recipe.description && (
                        <p className="mt-1 text-sm leading-relaxed text-[#6B7268]">
                          {currentCard.recipe.description}
                        </p>
                      )}
                    </div>

                    {/* Nutrition & Cost Grid */}
                    <div className="grid grid-cols-3 gap-2 rounded-2xl bg-[#F7F6F2] p-3 text-center">
                      <div>
                        <div className="text-[11px] font-medium text-[#6B7268]">Calories</div>
                        <div className="mt-0.5 flex items-center justify-center gap-1 text-sm font-extrabold text-[#14301E] tabular-nums">
                          <Flame className="h-3.5 w-3.5 text-amber-500" />
                          {currentCard.metrics.nutritionPerServing.kcal}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] font-medium text-[#6B7268]">Protein</div>
                        <div className="mt-0.5 text-sm font-extrabold text-[#14301E] tabular-nums">
                          {currentCard.metrics.nutritionPerServing.proteinG}g
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] font-medium text-[#6B7268]">Per serving</div>
                        <div className="mt-0.5 text-sm font-extrabold text-[#14301E] tabular-nums">
                          {formatEur(currentCard.metrics.costPerServingEur)}
                        </div>
                      </div>
                    </div>

                    {/* Hard Budget Guard Warning */}
                    {currentCardBudgetCheck && !currentCardBudgetCheck.allowed && (
                      <div
                        role="status"
                        className="flex items-start gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950"
                      >
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                        <span>
                          Exceeds remaining safe budget (max{' '}
                          <strong className="tabular-nums">
                            {formatEur(currentCardBudgetCheck.maxAllowedCandidateCost)}
                          </strong>{' '}
                          for this slot so you can still finish under{' '}
                          <strong className="tabular-nums">{formatEur(effectiveBudget)}</strong>).
                          Skip to see lighter-budget dishes.
                        </span>
                      </div>
                    )}

                    {/* Expandable Ingredient Preview */}
                    <div className="border-t border-[#ECEAE2] pt-3">
                      <button
                        type="button"
                        aria-expanded={showIngredients}
                        onClick={() => setShowIngredients((v) => !v)}
                        className="flex w-full items-center justify-between text-xs font-bold text-[#14301E] transition hover:text-[#2D6A3E]"
                      >
                        <span>
                          Ingredients preview ({currentCard.recipe.ingredients.length} items · serves{' '}
                          {settings.servings})
                        </span>
                        {showIngredients ? (
                          <ChevronUp className="h-4 w-4" />
                        ) : (
                          <ChevronDown className="h-4 w-4" />
                        )}
                      </button>

                      {showIngredients && (
                        <ul className="mt-2.5 grid grid-cols-1 gap-1.5 text-xs text-[#475348] sm:grid-cols-2">
                          {currentCard.recipe.ingredients.map((ing) => {
                            const scaled = scaleQuantity(
                              ing.quantity,
                              currentCard.recipe.servings,
                              settings.servings
                            );
                            const qtyLabel = Number.isInteger(scaled)
                              ? String(scaled)
                              : scaled.toFixed(1).replace(/\.0$/, '');
                            return (
                              <li
                                key={ing.id}
                                className="flex items-baseline justify-between gap-2 rounded-xl bg-[#F7F6F2] px-2.5 py-1.5"
                              >
                                <span className="truncate font-medium text-[#14301E]">
                                  {ing.name}
                                </span>
                                <span className="shrink-0 text-[11px] text-[#6B7268] tabular-nums">
                                  {qtyLabel} {ing.unit}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  </div>
                </article>

                {/* Tactile Action Bar: Skip · Undo · Cook this */}
                <div className="space-y-3 pt-1">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleSkipCurrent}
                      className="flex h-13 flex-1 items-center justify-center gap-2 rounded-full border border-[#D8D6CC] bg-white px-4 text-sm font-bold text-[#14301E] shadow-xs transition hover:bg-[#F1EFE8] active:scale-[0.98]"
                    >
                      <X className="h-4 w-4" />
                      Skip
                    </button>

                    <button
                      type="button"
                      disabled={history.length === 0}
                      onClick={handleUndo}
                      aria-label="Undo last choice"
                      title="Undo (Z)"
                      className="flex h-13 w-13 shrink-0 items-center justify-center rounded-full border border-[#D8D6CC] bg-white text-[#14301E] shadow-xs transition hover:bg-[#F1EFE8] active:scale-95 disabled:opacity-40"
                    >
                      <Undo2 className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      disabled={!currentCardBudgetCheck?.allowed}
                      onClick={handlePickCurrent}
                      className="flex h-13 flex-[1.4] items-center justify-center gap-2 rounded-full bg-[#D8F94A] px-5 text-sm font-extrabold text-[#14301E] shadow-[0_6px_18px_rgba(216,249,74,0.45)] transition hover:bg-[#cef238] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Check className="h-4 w-4 stroke-[2.75]" />
                      Cook this
                    </button>
                  </div>

                  {/* Fill the rest for me shortcut */}
                  {pickedIds.length >= 1 && remainingSlots > 0 && (
                    <button
                      type="button"
                      onClick={handleAutoFillRest}
                      className="flex w-full items-center justify-center gap-2 rounded-full border border-[#14301E]/20 bg-[#ECF9B8]/70 px-4 py-2.5 text-xs font-bold text-[#14301E] transition hover:bg-[#ECF9B8]"
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      Fill the remaining {remainingSlots}{' '}
                      {remainingSlots === 1 ? 'dinner' : 'dinners'} for me under budget
                    </button>
                  )}
                </div>
              </>
            ) : (
              /* Deck exhausted state */
              <div className="my-auto rounded-3xl border border-[#E5E6DC] bg-white p-6 text-center shadow-sm">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#ECF9B8] text-[#14301E]">
                  <RotateCcw className="h-5 w-5" />
                </div>
                <h2 className="mt-3 text-lg font-extrabold text-[#14301E]">
                  You&apos;ve seen all matching dishes
                </h2>
                <p className="mt-1 text-xs text-[#6B7268]">
                  You have {pickedIds.length} of {targetPickCount} dinners picked. Review skipped
                  dishes or let mise smart-fill the remaining {remainingSlots} under budget.
                </p>
                <div className="mt-5 flex flex-col gap-2.5 sm:flex-row">
                  {skippedIds.length > 0 && (
                    <button
                      type="button"
                      onClick={handleReviewSkipped}
                      className="flex flex-1 items-center justify-center gap-2 rounded-full border border-[#D8D6CC] bg-white px-4 py-3 text-xs font-bold text-[#14301E] transition hover:bg-[#F1EFE8]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Review skipped ({skippedIds.length})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleAutoFillRest}
                    className="flex flex-1 items-center justify-center gap-2 rounded-full bg-[#D8F94A] px-4 py-3 text-xs font-extrabold text-[#14301E] shadow-sm transition hover:bg-[#cef238]"
                  >
                    <Wand2 className="h-3.5 w-3.5" />
                    Fill the rest for me
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* STAGE 3 — Arrange Mon–Sun & Lock In */}
        {stage === 3 && (
          <div className="flex flex-1 flex-col justify-between space-y-5">
            <div className="space-y-4">
              <div>
                <h1 className="text-2xl font-extrabold tracking-tight text-[#14301E]">
                  Your Mon–Sun lineup
                </h1>
                <p className="mt-1 text-xs text-[#6B7268]">
                  Quick weeknights are placed Mon–Thu and longer dishes on Fri–Sun. Tap any two
                  unlocked days to swap them.
                </p>
              </div>

              {/* Weekly Recap Card */}
              <div className="grid grid-cols-3 gap-2 rounded-3xl bg-[#14301E] p-4 text-white shadow-sm">
                <div>
                  <div className="text-[11px] font-medium text-white/70">Weekly total</div>
                  <div className="mt-0.5 text-lg font-extrabold text-[#D8F94A] tabular-nums">
                    {formatEur(arrangedStats.totalCostEur)}
                  </div>
                  <div className="text-[10px] text-white/70 tabular-nums">
                    {arrangedStats.headroomEur >= 0
                      ? `${formatEur(arrangedStats.headroomEur)} under cap`
                      : `${formatEur(Math.abs(arrangedStats.headroomEur))} over cap`}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-white/70">Avg kcal</div>
                  <div className="mt-0.5 text-lg font-extrabold tabular-nums">
                    {arrangedStats.avgKcal}
                  </div>
                  <div className="text-[10px] text-white/70">per serving</div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-white/70">Avg protein</div>
                  <div className="mt-0.5 text-lg font-extrabold tabular-nums">
                    {arrangedStats.avgProteinG}g
                  </div>
                  <div className="text-[10px] text-white/70">per serving</div>
                </div>
              </div>

              {swapSourceDay !== null && (
                <div className="flex items-center justify-between rounded-2xl bg-[#ECF9B8] px-3.5 py-2 text-xs font-bold text-[#14301E]">
                  <span>
                    Tap another unlocked day to swap with {weekDays[swapSourceDay]?.fullName}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSwapSourceDay(null)}
                    className="underline"
                  >
                    Cancel
                  </button>
                </div>
              )}

              {/* 7-day tap-to-swap list */}
              <div className="space-y-2">
                {arrangedDays.map((day) => {
                  const meta = weekDays[day.dayIndex];
                  const recipe = recipesById.get(day.recipeId);
                  const metrics = metricsByRecipeId[day.recipeId];
                  if (!meta || !recipe || !metrics) return null;

                  const totalMin = recipe.prepMin + recipe.cookMin;
                  const isSwapSource = swapSourceDay === day.dayIndex;
                  const isWeekend = day.dayIndex >= 4;

                  return (
                    <button
                      key={day.dayIndex}
                      type="button"
                      disabled={day.locked}
                      onClick={() => handleTapDayForSwap(day.dayIndex)}
                      className={`flex w-full items-center gap-3 rounded-2xl border bg-white p-3 text-left transition ${
                        isSwapSource
                          ? 'border-[#14301E] ring-2 ring-[#D8F94A]'
                          : day.locked
                            ? 'cursor-default border-[#ECEAE2] opacity-85'
                            : 'border-[#ECEAE2] hover:border-[#14301E]/35'
                      }`}
                    >
                      <div className="w-11 shrink-0 text-center">
                        <div className="text-[11px] font-extrabold uppercase tracking-wide text-[#14301E]">
                          {meta.fullName.slice(0, 3)}
                        </div>
                        <div className="text-[10px] font-medium text-[#6B7268]">
                          {meta.shortDate}
                        </div>
                      </div>

                      <RecipeThumbnail
                        recipe={recipe}
                        className="h-12 w-12 shrink-0 rounded-xl"
                      />

                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-bold text-[#14301E]">
                          {recipe.title}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#6B7268]">
                          <span className="tabular-nums">{totalMin} min</span>
                          <span>·</span>
                          <span className="font-semibold text-[#14301E] tabular-nums">
                            {formatEur(metrics.totalCostEur)}
                          </span>
                          {day.locked ? (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-[#ECF9B8] px-1.5 py-0.5 text-[10px] font-bold text-[#14301E]">
                              <Lock className="h-2.5 w-2.5" />
                              Locked
                            </span>
                          ) : (
                            <span className="rounded-full bg-[#F1EFE8] px-1.5 py-0.5 text-[10px] font-semibold text-[#475348]">
                              {isWeekend ? 'Weekend' : totalMin <= 30 ? 'Quick weeknight' : 'Weeknight'}
                            </span>
                          )}
                        </div>
                      </div>

                      {!day.locked && (
                        <span
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                            isSwapSource
                              ? 'bg-[#D8F94A] text-[#14301E]'
                              : 'bg-[#F7F6F2] text-[#6B7268]'
                          }`}
                          aria-hidden="true"
                        >
                          <ArrowUpDown className="h-3.5 w-3.5" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2.5 pt-2">
              <button
                type="button"
                disabled={saving || arrangedDays.length !== 7}
                onClick={handleLockInWeek}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-[#D8F94A] px-6 py-4 text-base font-extrabold text-[#14301E] shadow-[0_8px_24px_rgba(216,249,74,0.5)] transition hover:bg-[#cef238] active:scale-[0.99] disabled:opacity-50"
              >
                <Check className="h-5 w-5 stroke-[2.5]" />
                {saving ? 'Saving your week…' : 'Lock in my week'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleBackToPicker}
                className="w-full rounded-full py-2 text-center text-xs font-semibold text-[#6B7268] transition hover:text-[#14301E]"
              >
                Back to dinner picker
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
