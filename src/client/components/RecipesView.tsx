import { useMemo, useState } from 'react';
import { Clock, Flame, Heart, Link2, Plus, Search } from 'lucide-react';
import type { Recipe, RecipeMetrics } from '../../shared/types.js';
import { formatEur } from '../../shared/units.js';
import {
  filterRecipes,
  getRecipeFallbackEmoji,
  safeExternalUrl,
  type RecipeFilterTab,
} from '../recipeDisplay.js';

interface Props {
  recipes: Recipe[];
  metricsByRecipeId: Record<string, RecipeMetrics>;
  onSelectRecipe: (id: string) => void;
  onToggleFavorite: (id: string) => Promise<void>;
  onOpenImportSheet: () => void;
}

const FILTER_TABS: Array<[RecipeFilterTab, string]> = [
  ['all', 'All'],
  ['favorites', 'Favourites'],
  ['imported', 'Imported'],
];

const CARD_GRADIENTS = [
  'from-[#1B3A26] via-[#2C5436] to-[#6B8A2D]',
  'from-[#263C24] via-[#3B5E31] to-[#87A532]',
  'from-[#1E3328] via-[#345440] to-[#5F7E37]',
  'from-[#233925] via-[#405F2E] to-[#7F9E34]',
];

function cardGradientFor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return CARD_GRADIENTS[hash % CARD_GRADIENTS.length]!;
}

export function RecipesView({
  recipes,
  metricsByRecipeId,
  onSelectRecipe,
  onToggleFavorite,
  onOpenImportSheet,
}: Props) {
  const [filterTab, setFilterTab] = useState<RecipeFilterTab>('all');
  const [search, setSearch] = useState('');
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const filtered = useMemo(
    () => filterRecipes(recipes, filterTab, search),
    [recipes, filterTab, search]
  );

  return (
    <div className="-mx-4 -mt-5 min-h-[calc(100vh-3.5rem)] bg-[#F6F5F0] px-4 py-6 text-[#132A1B] sm:mx-0 sm:mt-0 sm:rounded-[32px] sm:border sm:border-[#E6E3DA] sm:p-6 sm:shadow-[0_4px_24px_rgba(19,42,27,0.05)]">
      <div className="space-y-5">
        {/* Header with bold title + circular electric-lime + button */}
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-3xl font-bold tracking-tight text-[#132A1B]">Recipes</h1>
          <button
            type="button"
            onClick={onOpenImportSheet}
            aria-label="Import or add recipe"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-[#C8E64C] text-[#132A1B] shadow-xs transition hover:bg-[#bddb41] active:scale-95"
          >
            <Plus className="h-5 w-5 stroke-[2.5]" />
          </button>
        </div>

        {/* Segmented Pill Filter: All | Favourites | Imported */}
        <div
          role="tablist"
          aria-label="Filter recipes"
          className="grid grid-cols-3 gap-1 rounded-full bg-[#E9E7E0] p-1"
        >
          {FILTER_TABS.map(([key, label]) => {
            const active = filterTab === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilterTab(key)}
                className={`rounded-full py-2 text-xs font-semibold transition sm:text-sm ${
                  active
                    ? 'bg-white text-[#132A1B] shadow-xs'
                    : 'text-[#4A564C] hover:text-[#132A1B]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* Clean Search Bar */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7B847D]" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search recipes or tags…"
            aria-label="Search recipes"
            className="w-full rounded-2xl border border-[#E6E3DA] bg-white py-2.5 pl-10 pr-4 text-sm text-[#132A1B] placeholder:text-[#8E9690] shadow-[0_1px_4px_rgba(19,42,27,0.03)] focus:border-[#132A1B] focus:outline-none"
          />
        </div>

        {/* Empty State (matching Whipp import.png) */}
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-14 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#DCE5B8] text-[#132A1B]">
              {filterTab === 'imported' ? (
                <Link2 className="h-7 w-7" />
              ) : (
                <Heart className="h-7 w-7" />
              )}
            </div>
            <h2 className="mt-4 text-lg font-bold text-[#132A1B]">
              {filterTab === 'favorites'
                ? 'No favourites yet'
                : filterTab === 'imported'
                  ? 'No imported recipes yet'
                  : 'No matching recipes'}
            </h2>
            <p className="mt-1.5 max-w-xs text-sm text-[#5B655D]">
              {filterTab === 'favorites'
                ? 'Tap the heart on any recipe and it will wait for you here.'
                : filterTab === 'imported'
                  ? 'Tap the + button to import a recipe link with a Cooking for Engineers table.'
                  : 'Try a different search term or tap + to add a new recipe.'}
            </p>
            {filterTab === 'imported' && (
              <button
                type="button"
                onClick={onOpenImportSheet}
                className="mt-5 rounded-full bg-[#C8E64C] px-5 py-2.5 text-xs font-bold text-[#132A1B] transition hover:bg-[#bddb41]"
              >
                Import a Recipe
              </button>
            )}
          </div>
        ) : (
          /* Visual Photo Recipe Cards */
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((r) => {
              const m = metricsByRecipeId[r.id];
              const totalMin = r.prepMin + r.cookMin;
              const safeImageUrl = !failedImages[r.id] ? safeExternalUrl(r.imageUrl) : null;
              return (
                <article
                  key={r.id}
                  className="group flex flex-col overflow-hidden rounded-3xl border border-[#ECEAE3] bg-white shadow-[0_2px_12px_rgba(19,42,27,0.05)] transition hover:shadow-[0_6px_20px_rgba(19,42,27,0.09)]"
                >
                  {/* Visual Photo / Warm Gradient Header */}
                  <div className="relative h-40 w-full overflow-hidden">
                    <button
                      type="button"
                      onClick={() => onSelectRecipe(r.id)}
                      className="block h-full w-full text-left focus:outline-none"
                    >
                      {safeImageUrl ? (
                        <img
                          src={safeImageUrl}
                          alt={r.title}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setFailedImages((prev) => ({ ...prev, [r.id]: true }))
                          }
                          className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                        />
                      ) : (
                        <div
                          className={`relative flex h-full w-full items-center justify-center bg-gradient-to-br ${cardGradientFor(r.id)}`}
                        >
                          <div
                            className="pointer-events-none absolute inset-0 opacity-30"
                            style={{
                              backgroundImage:
                                'radial-gradient(circle at 25% 25%, rgba(200,230,76,0.5), transparent 55%)',
                            }}
                          />
                          <span
                            role="img"
                            aria-hidden="true"
                            className="relative flex h-14 w-14 items-center justify-center rounded-full bg-white/15 text-3xl backdrop-blur-xs ring-1 ring-white/25 transition duration-300 group-hover:scale-105"
                          >
                            {getRecipeFallbackEmoji(r)}
                          </span>
                        </div>
                      )}
                    </button>

                    {/* Floating Heart + Price Pill */}
                    <div className="pointer-events-none absolute inset-x-3 top-3 flex items-center justify-between gap-2">
                      {m ? (
                        <span className="rounded-full bg-white/95 px-2.5 py-1 text-xs font-bold text-[#132A1B] shadow-sm backdrop-blur-xs">
                          {formatEur(m.costPerServingEur)} pp
                        </span>
                      ) : (
                        <span />
                      )}
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(r.id)}
                        aria-label={r.isFavorite ? 'Remove from favourites' : 'Add to favourites'}
                        className="pointer-events-auto flex h-8 w-8 items-center justify-center rounded-full bg-white/95 text-[#132A1B] shadow-sm backdrop-blur-xs transition hover:bg-white active:scale-95"
                      >
                        <Heart
                          className={`h-4 w-4 ${
                            r.isFavorite ? 'fill-rose-500 text-rose-500' : 'text-[#132A1B]'
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Card Body */}
                  <div className="flex flex-1 flex-col justify-between p-4">
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {totalMin > 0 && totalMin <= 30 && (
                          <span className="rounded-full bg-[#EEF6C7] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E3A24]">
                            Quick prep
                          </span>
                        )}
                        {r.sourceUrl && (
                          <span className="rounded-full bg-[#F0EFE9] px-2.5 py-0.5 text-[11px] font-medium text-[#5B655D]">
                            Imported
                          </span>
                        )}
                        {r.dietaryTags.slice(0, 2).map((tag) => (
                          <span
                            key={tag}
                            className="rounded-full bg-[#EEF6C7] px-2.5 py-0.5 text-[11px] font-semibold capitalize text-[#1E3A24]"
                          >
                            {tag.replace(/-/g, ' ')}
                          </span>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={() => onSelectRecipe(r.id)}
                        className="block text-left text-base font-bold leading-snug text-[#132A1B] transition hover:text-[#3A6320]"
                      >
                        {r.title}
                      </button>

                      {r.description && (
                        <p className="line-clamp-2 text-xs leading-relaxed text-[#5B655D]">
                          {r.description}
                        </p>
                      )}
                    </div>

                    {m && (
                      <div className="mt-4 flex items-center justify-between border-t border-[#F0EFE9] pt-3 text-xs text-[#5B655D]">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5" />
                          {totalMin}m
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Flame className="h-3.5 w-3.5" />
                          {m.nutritionPerServing.kcal} kcal · {m.nutritionPerServing.proteinG}g P
                        </span>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
