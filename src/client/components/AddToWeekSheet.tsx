import { AlertTriangle, CalendarPlus, Check, Lock } from 'lucide-react';
import type { MealPlan, Recipe, RecipeMetrics } from '../../shared/types.js';
import { formatEur } from '../../shared/units.js';
import { BottomSheet, LimeButton } from './ui/index.js';

const DAY_LABELS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const DAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

interface Props {
  recipe: Recipe;
  recipeMetrics?: RecipeMetrics;
  plan: MealPlan | null;
  recipesById: Map<string, Recipe>;
  submittingDay: number | null;
  generatingPlan: boolean;
  error: string | null;
  onPickDay: (dayIndex: number) => Promise<void>;
  onGeneratePlan: () => Promise<void>;
  onClose: () => void;
}

export function AddToWeekSheet({
  recipe,
  recipeMetrics,
  plan,
  recipesById,
  submittingDay,
  generatingPlan,
  error,
  onPickDay,
  onGeneratePlan,
  onClose,
}: Props) {
  const subtitle = recipeMetrics
    ? `${recipe.title} · ${formatEur(recipeMetrics.costPerServingEur)} pp · ${recipeMetrics.nutritionPerServing.kcal} kcal`
    : recipe.title;

  return (
    <BottomSheet title="Add to this week" subtitle={subtitle} onClose={onClose}>
      <div className="space-y-3 p-4">
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl border border-danger/25 bg-danger-soft px-3.5 py-3 text-xs leading-relaxed text-danger"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {!plan ? (
          <div className="space-y-3 rounded-2xl border border-border-warm bg-surface p-5 text-center">
            <p className="text-sm font-semibold text-forest">No meal plan for this week yet</p>
            <p className="text-xs text-sage">
              Generate your 7-day plan first, then pick which day to place this recipe on.
            </p>
            <LimeButton
              type="button"
              size="sm"
              disabled={generatingPlan}
              onClick={() => void onGeneratePlan()}
            >
              {generatingPlan ? 'Generating plan…' : 'Generate 7-day plan'}
            </LimeButton>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="px-1 text-xs text-sage">
              Choose a day to replace its dinner. Your weekly budget cap and allergen rules are
              checked automatically.
            </p>

            <div className="divide-y divide-border-warm overflow-hidden rounded-2xl border border-border-warm bg-surface">
              {DAY_LABELS.map((dayName, dayIndex) => {
                const plannedDay = plan.days.find((d) => d.dayIndex === dayIndex);
                const existingRecipe = plannedDay ? recipesById.get(plannedDay.recipeId) : undefined;
                const isAlreadyPlanned = plannedDay?.recipeId === recipe.id;
                const isSubmitting = submittingDay === dayIndex;
                const disabled = submittingDay !== null || isAlreadyPlanned;

                return (
                  <button
                    key={dayName}
                    type="button"
                    disabled={disabled}
                    onClick={() => void onPickDay(dayIndex)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-cream/80 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-9 w-11 shrink-0 items-center justify-center rounded-xl bg-mist text-xs font-bold text-forest">
                        {DAY_SHORT[dayIndex]}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-forest">
                          <span className="truncate">
                            {existingRecipe ? existingRecipe.title : 'Open slot'}
                          </span>
                          {plannedDay?.locked && (
                            <Lock
                              className="h-3 w-3 shrink-0 text-sage"
                              aria-label="Locked day"
                            />
                          )}
                        </div>
                        <div className="text-[11px] text-sage">
                          {isAlreadyPlanned
                            ? 'Already planned on this day'
                            : `Replace ${dayName}'s dinner`}
                        </div>
                      </div>
                    </div>

                    {isAlreadyPlanned ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-lime-soft px-2.5 py-1 text-[11px] font-bold text-forest">
                        <Check className="h-3 w-3" />
                        Planned
                      </span>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-forest px-3 py-1 text-[11px] font-semibold text-white">
                        <CalendarPlus className="h-3 w-3 text-lime" />
                        {isSubmitting ? 'Adding…' : 'Pick'}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
