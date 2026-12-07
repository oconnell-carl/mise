import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  List,
  Lock,
  RefreshCw,
  RotateCw,
  Sparkles,
  Store,
  Unlock,
} from 'lucide-react';
import type {
  MealPlan,
  Recipe,
  RecipeMetrics,
  StoreId,
  StoreInfo,
} from '../../shared/types.js';
import { formatEur } from '../../shared/units.js';
import { RecipeThumbnail } from './RecipeThumbnail.js';
import { CurvedHeader, PrimaryButton, SecondaryButton } from './ui/index.js';

const FULL_DAY_NAMES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

const SHORT_DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

const MONTH_SHORT = [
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

export interface WeekDayMeta {
  dayIndex: number;
  isoDate: string;
  letter: string;
  fullName: string;
  dayNumber: number;
  monthShort: string;
  shortDate: string;
}

export function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function buildWeekDays(weekStart: string): WeekDayMeta[] {
  const base = new Date(`${weekStart}T00:00:00Z`);
  return FULL_DAY_NAMES.map((fullName, idx) => {
    const d = new Date(base);
    d.setUTCDate(base.getUTCDate() + idx);
    const monthShort = MONTH_SHORT[d.getUTCMonth()] ?? '';
    const dayNumber = d.getUTCDate();
    return {
      dayIndex: idx,
      isoDate: d.toISOString().slice(0, 10),
      letter: SHORT_DAY_LETTERS[idx]!,
      fullName,
      dayNumber,
      monthShort,
      shortDate: `${monthShort} ${dayNumber}`,
    };
  });
}

export function formatWeekRangeLabel(
  weekStart: string,
  casing: 'upper' | 'title' = 'upper'
): string {
  const days = buildWeekDays(weekStart);
  const first = days[0]!;
  const last = days[6]!;
  const m1 = casing === 'upper' ? first.monthShort.toUpperCase() : first.monthShort;
  const m2 = casing === 'upper' ? last.monthShort.toUpperCase() : last.monthShort;
  if (first.monthShort === last.monthShort) {
    return `${m1} ${first.dayNumber} – ${last.dayNumber}`;
  }
  return `${m1} ${first.dayNumber} – ${m2} ${last.dayNumber}`;
}

export function getTodayDublinIso(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Dublin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

export function deriveRecipePills(recipe: Recipe, metrics: RecipeMetrics): string[] {
  const pills: string[] = [];
  const totalMin = recipe.prepMin + recipe.cookMin;

  if (totalMin <= 25) {
    pills.push('Quick prep');
  }
  if (recipe.dietaryTags.includes('high-protein') || metrics.nutritionPerServing.proteinG >= 30) {
    pills.push('High protein');
  }
  if (pills.length < 2 && recipe.dietaryTags.includes('budget')) {
    pills.push('Budget');
  }
  if (pills.length < 2 && recipe.dietaryTags.includes('vegan')) {
    pills.push('Vegan');
  } else if (pills.length < 2 && recipe.dietaryTags.includes('vegetarian')) {
    pills.push('Vegetarian');
  } else if (pills.length < 2 && recipe.dietaryTags.includes('pescatarian')) {
    pills.push('Pescatarian');
  }
  if (pills.length < 2 && recipe.dietaryTags.includes('gluten-free')) {
    pills.push('Gluten-free');
  }
  if (pills.length < 2) {
    pills.push('Comfort');
  }
  return pills.slice(0, 2);
}

interface WeeklyPlanViewProps {
  selectedWeek: string;
  currentWeek: string;
  availableWeeks: string[];
  plan: MealPlan | null;
  recipesById: Map<string, Recipe>;
  metricsByRecipeId: Record<string, RecipeMetrics>;
  stores: StoreInfo[];
  selectedStoreId: StoreId;
  budgetCap: number;
  servings: number;
  groceryItemCount: number;
  regenerating: boolean;
  onSelectWeek: (weekStart: string) => void;
  onSelectStore: (storeId: StoreId) => void;
  onRegeneratePlan: () => void;
  onSelectRecipe: (recipeId: string) => void;
  onOpenSwap: (dayIndex: number) => void;
  onToggleLock: (dayIndex: number) => void;
  onGoToShop: () => void;
  onOpenQuiz: () => void;
}

export function WeeklyPlanView({
  selectedWeek,
  currentWeek,
  availableWeeks,
  plan,
  recipesById,
  metricsByRecipeId,
  stores,
  selectedStoreId,
  budgetCap,
  servings,
  groceryItemCount,
  regenerating,
  onSelectWeek,
  onSelectStore,
  onRegeneratePlan,
  onSelectRecipe,
  onOpenSwap,
  onToggleLock,
  onGoToShop,
  onOpenQuiz,
}: WeeklyPlanViewProps) {
  const todayIso = useMemo(() => getTodayDublinIso(), []);
  const weekDays = useMemo(() => buildWeekDays(selectedWeek), [selectedWeek]);
  const weekRangeLabel = useMemo(() => formatWeekRangeLabel(selectedWeek, 'title'), [selectedWeek]);

  const initialDayIndex = useMemo(() => {
    const todayIdx = weekDays.findIndex((d) => d.isoDate === todayIso);
    return todayIdx >= 0 ? todayIdx : 0;
  }, [weekDays, todayIso]);

  const [activeDayIndex, setActiveDayIndex] = useState<number>(initialDayIndex);
  const [showWeekPicker, setShowWeekPicker] = useState(false);

  const daySectionRefs = useRef<Array<HTMLElement | null>>([]);
  const weekPickerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setActiveDayIndex(initialDayIndex);
  }, [initialDayIndex, selectedWeek]);

  useEffect(() => {
    if (!showWeekPicker) return;
    const handleOutside = (e: MouseEvent) => {
      if (weekPickerRef.current && !weekPickerRef.current.contains(e.target as Node)) {
        setShowWeekPicker(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [showWeekPicker]);

  const sortedWeeks = useMemo(() => {
    const set = new Set<string>([...availableWeeks, currentWeek, selectedWeek, addDaysIso(currentWeek, 7)]);
    return Array.from(set).sort();
  }, [availableWeeks, currentWeek, selectedWeek]);

  const currentWeekPos = sortedWeeks.indexOf(selectedWeek);
  const prevWeek = currentWeekPos > 0 ? sortedWeeks[currentWeekPos - 1] : null;
  const nextWeek = currentWeekPos >= 0 && currentWeekPos < sortedWeeks.length - 1 ? sortedWeeks[currentWeekPos + 1] : null;

  const planTotalCost = useMemo(() => {
    if (!plan) return 0;
    return plan.days.reduce((sum, d) => {
      const m = metricsByRecipeId[d.recipeId];
      return sum + (m ? m.totalCostEur : 0);
    }, 0);
  }, [plan, metricsByRecipeId]);

  const mealCount = plan?.days.length ?? 0;
  const budgetPct = Math.min(100, Math.round((planTotalCost / Math.max(1, budgetCap)) * 100));
  const overBudget = planTotalCost > budgetCap + 0.001;

  const handleSelectDay = (dayIndex: number) => {
    setActiveDayIndex(dayIndex);
    const el = daySectionRefs.current[dayIndex];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const orderedDays = useMemo(() => {
    if (!plan) return [];
    return [...plan.days].sort((a, b) => a.dayIndex - b.dayIndex);
  }, [plan]);

  return (
    <div className="space-y-6 pb-20 sm:pb-16">
      {/* Editorial Espresso-Ink Kitchen Header */}
      <CurvedHeader>
        <div className="mx-auto max-w-2xl space-y-5">
          {/* Top bar: mise wordmark (mobile) / week label (desktop) + calendar week history */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-baseline gap-2.5">
              <span className="inline-flex items-baseline gap-1 font-display text-2xl font-semibold leading-none tracking-tight text-ivory select-none sm:hidden">
                mise
                <span className="h-1.5 w-1.5 rounded-full bg-copper-light" aria-hidden="true" />
              </span>
              <span className="hidden text-sm font-medium text-ivory/80 sm:inline">
                {selectedWeek === currentWeek ? 'This week' : 'Week of'} · {weekRangeLabel}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-1.5 rounded-xl bg-ivory/10 px-3 py-1.5 text-xs font-medium text-ivory/90 transition-colors duration-150 hover:bg-ivory/15">
                <Store className="h-3.5 w-3.5 shrink-0 stroke-[1.5] text-copper-light" />
                <select
                  aria-label="Select Irish supermarket"
                  value={selectedStoreId}
                  onChange={(e) => onSelectStore(e.target.value as StoreId)}
                  className="cursor-pointer bg-transparent pr-1 text-xs font-medium text-ivory focus:outline-none [&>option]:bg-ink [&>option]:text-ivory"
                >
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="relative" ref={weekPickerRef}>
                <button
                  type="button"
                  aria-label="Choose week"
                  aria-expanded={showWeekPicker}
                  onClick={() => setShowWeekPicker((v) => !v)}
                  className="flex h-9 w-9 items-center justify-center rounded-xl bg-ivory/10 text-ivory transition-colors duration-150 hover:bg-ivory/20"
                >
                  <Calendar className="h-4 w-4 stroke-[1.5]" />
                </button>

                {showWeekPicker && (
                  <div className="absolute right-0 top-11 z-40 w-60 rounded-2xl border border-rule bg-ivory p-2 text-ink shadow-[var(--shadow-floating)]">
                    <div className="px-2.5 py-1.5 text-xs font-medium text-ash">
                      Saved and upcoming weeks
                    </div>
                    <div className="max-h-64 space-y-0.5 overflow-y-auto">
                      {[...sortedWeeks].reverse().map((w) => {
                        const isSelected = w === selectedWeek;
                        const isCurrent = w === currentWeek;
                        return (
                          <button
                            key={w}
                            type="button"
                            onClick={() => {
                              onSelectWeek(w);
                              setShowWeekPicker(false);
                            }}
                            className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors duration-150 ${
                              isSelected
                                ? 'bg-ink text-ivory'
                                : 'text-ink hover:bg-stone'
                            }`}
                          >
                            <span>{formatWeekRangeLabel(w, 'title')}</span>
                            <span
                              className={`text-[11px] ${
                                isSelected ? 'text-copper-light' : 'text-umber'
                              }`}
                            >
                              {isCurrent ? 'This week' : w}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Mobile week label */}
          <div className="text-xs font-medium text-ivory/75 sm:hidden">
            {selectedWeek === currentWeek ? 'This week' : 'Week of'} · {weekRangeLabel}
          </div>

          {/* Hero budget readout */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <span className="font-display text-3xl font-medium leading-none tracking-tight text-ivory tabular-nums sm:text-4xl">
                  {formatEur(planTotalCost)}
                </span>
                <span className="text-sm text-ivory/70">
                  of {formatEur(budgetCap)} weekly cap
                </span>
              </div>
              <span className="text-xs font-medium tabular-nums text-ivory/70">
                {mealCount} {mealCount === 1 ? 'dinner' : 'dinners'} · {servings} {servings === 1 ? 'serving' : 'servings'}
              </span>
            </div>

            {overBudget && (
              <div className="inline-flex items-center rounded-lg bg-danger/25 px-2.5 py-1 text-xs font-medium text-ivory">
                {formatEur(planTotalCost - budgetCap)} over cap — regenerate to fit
              </div>
            )}

            {/* Hairline copper budget progress bar */}
            <div
              role="progressbar"
              aria-label="Weekly budget usage"
              aria-valuenow={Math.round(planTotalCost * 100) / 100}
              aria-valuemin={0}
              aria-valuemax={budgetCap}
              className="h-1.5 w-full overflow-hidden rounded-full bg-ivory/15"
            >
              <div
                className={`h-full rounded-full transition-[width] duration-300 ${
                  overBudget ? 'bg-danger' : 'bg-copper-light'
                }`}
                style={{ width: `${budgetPct}%` }}
              />
            </div>
          </div>

          {/* Interactive 7-day date strip */}
          <div className="flex items-center justify-between gap-1 border-t border-ivory/12 pt-3">
            <button
              type="button"
              aria-label="Previous week"
              disabled={!prevWeek}
              onClick={() => prevWeek && onSelectWeek(prevWeek)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ivory/70 transition-colors duration-150 hover:bg-ivory/10 hover:text-ivory disabled:opacity-30"
            >
              <ChevronLeft className="h-4 w-4 stroke-[1.5]" />
            </button>

            <div className="grid flex-1 grid-cols-7 gap-0.5">
              {weekDays.map((d) => {
                const isActive = activeDayIndex === d.dayIndex;
                const isToday = d.isoDate === todayIso;
                return (
                  <button
                    key={d.isoDate}
                    type="button"
                    aria-label={`${d.fullName} ${d.shortDate}`}
                    aria-pressed={isActive}
                    onClick={() => handleSelectDay(d.dayIndex)}
                    className="flex flex-col items-center gap-1 py-0.5 focus:outline-none"
                  >
                    <span
                      className={`text-[11px] font-medium ${
                        isActive
                          ? 'text-ivory'
                          : isToday
                            ? 'text-copper-light'
                            : 'text-ivory/55'
                      }`}
                    >
                      {d.letter}
                    </span>
                    <span
                      className={`flex h-9 w-9 items-center justify-center rounded-xl text-sm font-medium tabular-nums transition-colors duration-150 ${
                        isActive
                          ? 'bg-copper text-ivory'
                          : 'text-ivory/90 hover:bg-ivory/10'
                      }`}
                    >
                      {d.dayNumber}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              aria-label="Next week"
              disabled={!nextWeek}
              onClick={() => nextWeek && onSelectWeek(nextWeek)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ivory/70 transition-colors duration-150 hover:bg-ivory/10 hover:text-ivory disabled:opacity-30"
            >
              <ChevronRight className="h-4 w-4 stroke-[1.5]" />
            </button>
          </div>
        </div>
      </CurvedHeader>

      {/* Day-by-Day Vertical Meal Feed */}
      <div className="mx-auto max-w-2xl space-y-5">
        <button
          type="button"
          onClick={onOpenQuiz}
          className="flex w-full items-center justify-between gap-3 rounded-2xl border border-copper/20 bg-copper-soft px-4 py-3 text-left shadow-[var(--shadow-card)] transition-[border-color,background-color] duration-150 hover:border-copper/40 hover:bg-copper-soft/75"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ink text-copper-light">
              <Sparkles className="h-5 w-5 stroke-[1.5]" />
            </span>
            <div>
              <div className="font-display text-base font-medium text-ink">
                Plan My Week · Dinner Quiz
              </div>
              <div className="mt-0.5 text-xs leading-relaxed text-umber">
                Pick what you&apos;re craving under {formatEur(budgetCap)} in under a minute
              </div>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 shrink-0 stroke-[1.75] text-copper" />
        </button>

        {!plan || orderedDays.length === 0 ? (
          <div className="rounded-2xl border border-rule bg-ivory p-6 text-center shadow-[var(--shadow-card)]">
            <h2 className="font-display text-xl font-medium text-ink">
              No meals planned for this week
            </h2>
            <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-umber">
              Take the Dinner Quiz or auto-generate a 7-day plan for {servings} servings under your {formatEur(budgetCap)} budget cap.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <PrimaryButton size="md" onClick={onOpenQuiz}>
                <Sparkles className="h-4 w-4 stroke-[1.75]" />
                Start Dinner Quiz
              </PrimaryButton>
              <SecondaryButton size="md" disabled={regenerating} onClick={onRegeneratePlan}>
                <RotateCw className={`h-4 w-4 stroke-[1.75] ${regenerating ? 'animate-spin' : ''}`} />
                {regenerating ? 'Generating…' : 'Auto-generate week'}
              </SecondaryButton>
            </div>
          </div>
        ) : (
          orderedDays.map((day) => {
            const meta = weekDays[day.dayIndex];
            const recipe = recipesById.get(day.recipeId);
            const metrics = metricsByRecipeId[day.recipeId];
            if (!meta || !recipe || !metrics) return null;

            const isActive = activeDayIndex === day.dayIndex;
            const pills = deriveRecipePills(recipe, metrics);
            const totalMin = recipe.prepMin + recipe.cookMin;

            return (
              <section
                key={day.dayIndex}
                ref={(el) => {
                  daySectionRefs.current[day.dayIndex] = el;
                }}
                aria-label={`${meta.fullName} ${meta.shortDate}`}
                className="scroll-mt-20 space-y-2"
              >
                {/* Day heading */}
                <div className="flex items-baseline justify-between px-0.5">
                  <div className="flex items-baseline gap-2">
                    <h2 className="font-display text-xl font-medium tracking-tight text-ink">
                      {meta.fullName}
                    </h2>
                    <span className="text-xs font-medium text-ash">{meta.shortDate}</span>
                  </div>
                  {day.locked && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-copper-soft px-2 py-0.5 text-[11px] font-medium text-copper">
                      <Lock className="h-3 w-3 stroke-[1.75]" />
                      Locked
                    </span>
                  )}
                </div>

                {/* Porcelain Meal Card */}
                <article
                  onClick={() => setActiveDayIndex(day.dayIndex)}
                  className={`flex items-stretch gap-4 rounded-2xl border bg-ivory p-4 transition-[border-color,box-shadow] duration-150 ${
                    isActive
                      ? 'border-copper/50 shadow-[var(--shadow-raised)]'
                      : 'border-rule shadow-[var(--shadow-card)] hover:border-ink/25'
                  }`}
                >
                  {/* Left: Square rounded food thumbnail */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectRecipe(recipe.id);
                    }}
                    aria-label={`View ${recipe.title}`}
                    className="shrink-0 self-center rounded-xl focus:outline-none"
                  >
                    <RecipeThumbnail
                      recipe={recipe}
                      className="h-[88px] w-[88px] rounded-xl sm:h-24 sm:w-24"
                    />
                  </button>

                  {/* Right: Tags, Title, Description, Metadata */}
                  <div className="flex min-w-0 flex-1 flex-col justify-between">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {pills.map((pill) => (
                            <span
                              key={pill}
                              className="rounded-md bg-herb-soft px-2 py-0.5 text-[11px] font-medium text-herb"
                            >
                              {pill}
                            </span>
                          ))}
                        </div>

                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenSwap(day.dayIndex);
                            }}
                            title="Swap meal"
                            aria-label={`Swap ${meta.fullName} meal`}
                            className="flex h-7 w-7 items-center justify-center rounded-lg text-ash transition-colors duration-150 hover:bg-stone hover:text-ink"
                          >
                            <RefreshCw className="h-3.5 w-3.5 stroke-[1.6]" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleLock(day.dayIndex);
                            }}
                            title={day.locked ? 'Unlock day' : 'Lock day'}
                            aria-label={day.locked ? `Unlock ${meta.fullName}` : `Lock ${meta.fullName}`}
                            className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors duration-150 ${
                              day.locked
                                ? 'bg-copper-soft text-copper'
                                : 'text-ash hover:bg-stone hover:text-ink'
                            }`}
                          >
                            {day.locked ? (
                              <Lock className="h-3.5 w-3.5 stroke-[1.6]" />
                            ) : (
                              <Unlock className="h-3.5 w-3.5 stroke-[1.6]" />
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Recipe title */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectRecipe(recipe.id);
                        }}
                        className="mt-1.5 block text-left font-display text-base font-medium leading-snug text-ink transition-colors duration-150 hover:text-copper sm:text-lg"
                      >
                        {recipe.title}
                      </button>

                      {/* 1-line truncated description */}
                      {recipe.description && (
                        <p className="mt-0.5 truncate text-xs text-umber">
                          {recipe.description}
                        </p>
                      )}
                    </div>

                    {/* Bottom metadata row */}
                    <div className="mt-2.5 flex items-baseline justify-between gap-2 border-t border-rule/60 pt-2">
                      <span className="text-xs text-umber tabular-nums">
                        {totalMin} min · Serves {day.servings}
                      </span>
                      <span className="text-sm font-semibold text-ink tabular-nums">
                        {formatEur(metrics.costPerServingEur)} pp
                      </span>
                    </div>
                  </div>
                </article>
              </section>
            );
          })
        )}
      </div>

      {/* Floating Action Bar above the bottom nav */}
      <div className="pointer-events-none fixed inset-x-0 bottom-[76px] z-20 px-4 sm:bottom-5">
        <div className="pointer-events-auto mx-auto flex max-w-md items-center gap-2.5">
          <button
            type="button"
            disabled={regenerating}
            onClick={onRegeneratePlan}
            title="Regenerate 7-day plan"
            aria-label="Regenerate 7-day plan"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-rule bg-ivory text-ink shadow-[var(--shadow-floating)] transition-[background-color,transform] duration-150 hover:bg-stone active:scale-95 disabled:opacity-50"
          >
            <RotateCw className={`h-4 w-4 stroke-[1.75] ${regenerating ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={onGoToShop}
            className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-copper px-5 text-ivory shadow-[var(--shadow-floating)] transition-[background-color,transform] duration-150 hover:bg-copper-hover active:scale-[0.98]"
          >
            <List className="h-4 w-4 shrink-0 stroke-[1.75]" />
            <span className="text-sm font-semibold">Grocery list</span>
            <span className="rounded-md bg-ivory/15 px-2 py-0.5 text-xs font-medium tabular-nums text-ivory">
              {groceryItemCount} {groceryItemCount === 1 ? 'item' : 'items'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
