import { AlertTriangle, CalendarPlus, Check, Lock } from 'lucide-react';
import type { MealPlan, Recipe, RecipeMetrics } from '../../shared/types.js';
import { formatEur } from '../../shared/units.js';
import { formatKcalDisplay } from '../recipeDisplay.js';
import { BottomSheet, PrimaryButton } from './ui/index.js';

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
    ? `${recipe.title} · ${formatEur(recipeMetrics.costPerServingEur)} pp · ${formatKcalDisplay(recipeMetrics.nutritionPerServing.kcal, recipeMetrics.estimatedNutritionIngredientIds.length > 0)}`
    : recipe.title;

  return (
    <BottomSheet title="Add to this week" subtitle={subtitle} onClose={onClose}>
      <div className="space-y-3 p-4">
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-3 text-xs leading-relaxed text-danger"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.75]" />
            <span>{error}</span>
          </div>
        )}

        {!plan ? (
          <div className="space-y-3 rounded-2xl border border-rule bg-ivory p-5 text-center">
            <p className="font-display text-lg font-medium text-ink">No meal plan for this week yet</p>
            <p className="text-xs leading-relaxed text-umber">
              Generate your 7-day plan first, then pick which day to place this recipe on.
            </p>
            <PrimaryButton
              type="button"
              size="sm"
              disabled={generatingPlan}
              onClick={() => void onGeneratePlan()}
            >
              {generatingPlan ? 'Generating plan…' : 'Generate 7-day plan'}
            </PrimaryButton>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="px-1 text-xs leading-relaxed text-umber">
              Choose a day to replace its dinner. Your weekly budget cap and allergen rules are
              checked automatically.
            </p>

            <div className="divide-y divide-rule overflow-hidden rounded-2xl border border-rule bg-ivory">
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
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-150 hover:bg-linen disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-9 w-11 shrink-0 items-center justify-center rounded-lg bg-stone text-xs font-semibold text-umber">
                        {DAY_SHORT[dayIndex]}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-sm font-medium text-ink">
                          <span className="truncate">
                            {existingRecipe ? existingRecipe.title : 'Open slot'}
                          </span>
                          {plannedDay?.locked && (
                            <Lock
                              className="h-3 w-3 shrink-0 stroke-[1.75] text-ash"
                              aria-label="Locked day"
                            />
                          )}
                        </div>
                        <div className="text-[11px] text-ash">
                          {isAlreadyPlanned
                            ? 'Already planned on this day'
                            : `Replace ${dayName}'s dinner`}
                        </div>
                      </div>
                    </div>

                    {isAlreadyPlanned ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-herb-soft px-2.5 py-1 text-[11px] font-semibold text-herb">
                        <Check className="h-3 w-3 stroke-[2]" />
                        Planned
                      </span>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-ink px-3 py-1.5 text-[11px] font-semibold text-ivory">
                        <CalendarPlus className="h-3 w-3 stroke-[1.75] text-copper-light" />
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
