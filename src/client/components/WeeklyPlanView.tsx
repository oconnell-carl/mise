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

export function formatWeekRangeLabel(weekStart: string): string {
  const days = buildWeekDays(weekStart);
  const first = days[0]!;
  const last = days[6]!;
  if (first.monthShort === last.monthShort) {
    return `${first.monthShort.toUpperCase()} ${first.dayNumber} – ${last.dayNumber}`;
  }
  return `${first.monthShort.toUpperCase()} ${first.dayNumber} – ${last.monthShort.toUpperCase()} ${last.dayNumber}`;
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
}: WeeklyPlanViewProps) {
  const todayIso = useMemo(() => getTodayDublinIso(), []);
  const weekDays = useMemo(() => buildWeekDays(selectedWeek), [selectedWeek]);
  const weekRangeLabel = useMemo(() => formatWeekRangeLabel(selectedWeek), [selectedWeek]);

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
    <div className="min-h-screen bg-[#F7F6F2] text-[#14301E]">
      {/* Curved Deep Forest Green Header */}
      <section className="rounded-b-[28px] bg-[#14301E] px-4 pb-5 pt-4 text-white shadow-[0_8px_28px_rgba(20,48,30,0.18)] sm:px-6 sm:pt-5">
        <div className="mx-auto max-w-2xl space-y-4">
          {/* Top bar: lime mise wordmark + circular calendar/week-history button */}
          <div className="flex items-center justify-between">
            <span className="text-[26px] font-black italic tracking-tight text-[#D8F94A] leading-none select-none">
              mise
            </span>

            <div className="relative" ref={weekPickerRef}>
              <button
                type="button"
                aria-label="Choose week"
                aria-expanded={showWeekPicker}
                onClick={() => setShowWeekPicker((v) => !v)}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
              >
                <Calendar className="h-[18px] w-[18px]" />
              </button>

              {showWeekPicker && (
                <div className="absolute right-0 top-12 z-40 w-60 rounded-2xl border border-[#E2DFD5] bg-[#FBFBF9] p-2 text-[#14301E] shadow-xl">
                  <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6B7268]">
                    Saved &amp; upcoming weeks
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
                          className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-medium transition ${
                            isSelected
                              ? 'bg-[#14301E] text-white'
                              : 'text-[#14301E] hover:bg-[#ECEAE2]'
                          }`}
                        >
                          <span>{formatWeekRangeLabel(w)}</span>
                          <span
                            className={`text-[10px] font-semibold ${
                              isSelected ? 'text-[#D8F94A]' : 'text-[#6B7268]'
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

          {/* Summary row: THIS WEEK · DATE RANGE + selected Irish supermarket */}
          <div className="flex items-center justify-between gap-3">
            <span className="text-[11px] font-semibold uppercase tracking-[0.09em] text-white/80">
              {selectedWeek === currentWeek ? 'THIS WEEK' : 'WEEK OF'} · {weekRangeLabel}
            </span>

            <label className="inline-flex items-center gap-1.5 rounded-full bg-white/8 px-2.5 py-1 text-xs font-medium text-white/90 transition hover:bg-white/15">
              <Store className="h-3.5 w-3.5 shrink-0 text-white/75" />
              <select
                aria-label="Select Irish supermarket"
                value={selectedStoreId}
                onChange={(e) => onSelectStore(e.target.value as StoreId)}
                className="cursor-pointer bg-transparent pr-1 text-xs font-medium text-white focus:outline-none [&>option]:bg-[#14301E] [&>option]:text-white"
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Hero budget readout */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
              <span className="text-[32px] font-extrabold leading-none tracking-tight text-white tabular-nums">
                {formatEur(planTotalCost)}
              </span>
              <span className="text-sm text-white/70">
                of {formatEur(budgetCap)} budget · {mealCount} {mealCount === 1 ? 'meal' : 'meals'}
              </span>
            </div>

            {overBudget && (
              <div className="inline-flex items-center rounded-full bg-red-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-red-200">
                {formatEur(planTotalCost - budgetCap)} over cap — tap regenerate to fit
              </div>
            )}

            {/* Full-width electric-lime budget progress bar */}
            <div
              role="progressbar"
              aria-label="Weekly budget usage"
              aria-valuenow={Math.round(planTotalCost * 100) / 100}
              aria-valuemin={0}
              aria-valuemax={budgetCap}
              className="h-1.5 w-full overflow-hidden rounded-full bg-white/15"
            >
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  overBudget ? 'bg-red-400' : 'bg-[#D8F94A]'
                }`}
                style={{ width: `${budgetPct}%` }}
              />
            </div>
          </div>

          {/* Interactive 7-day date strip */}
          <div className="flex items-center justify-between gap-1 pt-1">
            <button
              type="button"
              aria-label="Previous week"
              disabled={!prevWeek}
              onClick={() => prevWeek && onSelectWeek(prevWeek)}
              className="flex h-8 w-7 shrink-0 items-center justify-center rounded-full text-white/75 transition hover:bg-white/10 hover:text-white disabled:opacity-30"
            >
              <ChevronLeft className="h-4 w-4" />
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
                    className="flex flex-col items-center gap-1.5 py-0.5 focus:outline-none"
                  >
                    <span
                      className={`text-[11px] font-semibold uppercase ${
                        isActive
                          ? 'text-white'
                          : isToday
                            ? 'text-[#D8F94A]'
                            : 'text-white/55'
                      }`}
                    >
                      {d.letter}
                    </span>
                    <span
                      className={`flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold tabular-nums transition ${
                        isActive
                          ? 'bg-[#D8F94A] text-[#14301E] shadow-sm'
                          : 'text-white hover:bg-white/10'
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
              className="flex h-8 w-7 shrink-0 items-center justify-center rounded-full text-white/75 transition hover:bg-white/10 hover:text-white disabled:opacity-30"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      {/* Day-by-Day Vertical Meal Feed */}
      <div className="mx-auto max-w-2xl space-y-5 px-4 pb-36 pt-5 sm:px-6 sm:pb-28">
        {!plan || orderedDays.length === 0 ? (
          <div className="rounded-2xl border border-[#E5E2D9] bg-white p-6 text-center shadow-[0_2px_10px_rgba(20,48,30,0.05)]">
            <h2 className="text-base font-bold text-[#14301E]">No meals planned for this week yet</h2>
            <p className="mt-1 text-xs text-[#6B7268]">
              Generate a 7-day meal plan for {servings} servings under your {formatEur(budgetCap)} budget cap.
            </p>
            <button
              type="button"
              disabled={regenerating}
              onClick={onRegeneratePlan}
              className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#D8F94A] px-5 py-2.5 text-xs font-bold text-[#14301E] shadow-sm transition hover:bg-[#cef238] disabled:opacity-60"
            >
              <Sparkles className="h-4 w-4" />
              {regenerating ? 'Generating…' : 'Generate 7-Day Plan'}
            </button>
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
                className="scroll-mt-6 space-y-2.5"
              >
                {/* Day heading */}
                <div className="flex items-baseline justify-between px-0.5">
                  <div className="flex items-baseline gap-2">
                    <h2 className="text-[19px] font-bold tracking-tight text-[#14301E]">
                      {meta.fullName}
                    </h2>
                    <span className="text-sm font-medium text-[#6B7268]">{meta.shortDate}</span>
                  </div>
                  {day.locked && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#ECF9B8] px-2 py-0.5 text-[10px] font-semibold text-[#24452B]">
                      <Lock className="h-2.5 w-2.5" />
                      Locked
                    </span>
                  )}
                </div>

                {/* Horizontal White Meal Card */}
                <article
                  onClick={() => setActiveDayIndex(day.dayIndex)}
                  className={`flex items-stretch gap-3.5 rounded-2xl border bg-white p-3.5 transition ${
                    isActive
                      ? 'border-[#14301E]/25 shadow-[0_6px_20px_rgba(20,48,30,0.09)] ring-2 ring-[#D8F94A]/70'
                      : 'border-[#ECEAE2] shadow-[0_2px_10px_rgba(20,48,30,0.05)] hover:border-[#D7D4C8]'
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
                    className="shrink-0 self-center rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#14301E]"
                  >
                    <RecipeThumbnail
                      recipe={recipe}
                      className="h-[88px] w-[88px] rounded-xl sm:h-24 sm:w-24"
                    />
                  </button>

                  {/* Right: Pills, Title, Description, Metadata */}
                  <div className="flex min-w-0 flex-1 flex-col justify-between">
                    <div>
                      {/* Top row: Soft-lime tag pills + subtle Swap & Lock controls */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {pills.map((pill) => (
                            <span
                              key={pill}
                              className="rounded-full bg-[#ECF9B8] px-2.5 py-0.5 text-[11px] font-semibold text-[#24452B]"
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
                            className="flex h-7 w-7 items-center justify-center rounded-full text-[#6B7268] transition hover:bg-[#F1EFE8] hover:text-[#14301E]"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleLock(day.dayIndex);
                            }}
                            title={day.locked ? 'Unlock day' : 'Lock day'}
                            aria-label={day.locked ? `Unlock ${meta.fullName}` : `Lock ${meta.fullName}`}
                            className={`flex h-7 w-7 items-center justify-center rounded-full transition ${
                              day.locked
                                ? 'bg-[#ECF9B8] text-[#14301E]'
                                : 'text-[#9CA399] hover:bg-[#F1EFE8] hover:text-[#14301E]'
                            }`}
                          >
                            {day.locked ? (
                              <Lock className="h-3.5 w-3.5" />
                            ) : (
                              <Unlock className="h-3.5 w-3.5" />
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
                        className="mt-1.5 block text-left text-[15px] font-bold leading-snug text-[#14301E] transition hover:text-[#2D6A3E] sm:text-base"
                      >
                        {recipe.title}
                      </button>

                      {/* 1-line truncated description */}
                      {recipe.description && (
                        <p className="mt-0.5 truncate text-xs text-[#6B7268]">
                          {recipe.description}
                        </p>
                      )}
                    </div>

                    {/* Bottom metadata row */}
                    <div className="mt-2.5 flex items-baseline justify-between gap-2">
                      <span className="text-xs font-medium text-[#6B7268]">
                        {totalMin} min · Serves {day.servings}
                      </span>
                      <span className="text-sm font-bold text-[#14301E] tabular-nums">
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
      <div className="pointer-events-none fixed inset-x-0 bottom-[74px] z-20 px-4 sm:bottom-5">
        <div className="pointer-events-auto mx-auto flex max-w-md items-center gap-3">
          <button
            type="button"
            disabled={regenerating}
            onClick={onRegeneratePlan}
            title="Regenerate 7-day plan"
            aria-label="Regenerate 7-day plan"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[#E2DFD5] bg-[#FBFBF9] text-[#14301E] shadow-[0_6px_20px_rgba(20,48,30,0.14)] transition hover:bg-white active:scale-95 disabled:opacity-60"
          >
            <RotateCw className={`h-5 w-5 ${regenerating ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={onGoToShop}
            className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-[#D8F94A] px-5 text-[#14301E] shadow-[0_6px_20px_rgba(20,48,30,0.16)] transition hover:bg-[#cef238] active:scale-[0.99]"
          >
            <List className="h-[18px] w-[18px] shrink-0 stroke-[2.25]" />
            <span className="text-[15px] font-bold">Grocery list</span>
            <span className="text-sm font-medium text-[#14301E]/70">
              {groceryItemCount} {groceryItemCount === 1 ? 'item' : 'items'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
