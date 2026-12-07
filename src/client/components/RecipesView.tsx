import { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  CalendarPlus,
  ChefHat,
  Clock,
  Flame,
  Heart,
  Link2,
  Plus,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { Recipe, RecipeMetrics } from '../../shared/types.js';
import { formatEur } from '../../shared/units.js';
import {
  CHEF_COLLECTION_TABS,
  QUICK_FILTER_OPTIONS,
  SORT_OPTIONS,
  extractCuisines,
  formatChefAttribution,
  getRecipeFallbackEmoji,
  matchesCollection,
  queryRecipes,
  safeExternalUrl,
  type RecipeCollection,
  type RecipeQuickFilter,
  type RecipeSortOption,
} from '../recipeDisplay.js';

interface Props {
  recipes: Recipe[];
  metricsByRecipeId: Record<string, RecipeMetrics>;
  onSelectRecipe: (id: string) => void;
  onToggleFavorite: (id: string) => Promise<void>;
  onAddToWeek: (recipe: Recipe) => void;
  onOpenImportSheet: () => void;
}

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
  onAddToWeek,
  onOpenImportSheet,
}: Props) {
  const [collection, setCollection] = useState<RecipeCollection>('all');
  const [quickFilters, setQuickFilters] = useState<RecipeQuickFilter[]>([]);
  const [selectedCuisine, setSelectedCuisine] = useState<string>('');
  const [sortBy, setSortBy] = useState<RecipeSortOption>('featured');
  const [search, setSearch] = useState('');
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const cuisines = useMemo(() => extractCuisines(recipes), [recipes]);

  const collectionCounts = useMemo(() => {
    const counts: Record<RecipeCollection, number> = {
      all: recipes.length,
      babish: 0,
      weissman: 0,
      'bon-appetit': 0,
      favorites: 0,
      imported: 0,
    };
    for (const r of recipes) {
      if (matchesCollection(r, 'babish')) counts.babish++;
      if (matchesCollection(r, 'weissman')) counts.weissman++;
      if (matchesCollection(r, 'bon-appetit')) counts['bon-appetit']++;
      if (matchesCollection(r, 'favorites')) counts.favorites++;
      if (matchesCollection(r, 'imported')) counts.imported++;
    }
    return counts;
  }, [recipes]);

  const filtered = useMemo(
    () =>
      queryRecipes(
        recipes,
        {
          collection,
          quickFilters,
          cuisine: selectedCuisine || null,
          searchQuery: search,
          sortBy,
        },
        metricsByRecipeId
      ),
    [recipes, collection, quickFilters, selectedCuisine, search, sortBy, metricsByRecipeId]
  );

  const toggleQuickFilter = (qf: RecipeQuickFilter) => {
    setQuickFilters((prev) =>
      prev.includes(qf) ? prev.filter((item) => item !== qf) : [...prev, qf]
    );
  };

  const hasActiveFilters =
    collection !== 'all' ||
    quickFilters.length > 0 ||
    selectedCuisine !== '' ||
    search.trim() !== '' ||
    sortBy !== 'featured';

  const resetFilters = () => {
    setCollection('all');
    setQuickFilters([]);
    setSelectedCuisine('');
    setSearch('');
    setSortBy('featured');
  };

  return (
    <div className="-mx-4 -mt-5 min-h-[calc(100vh-3.5rem)] bg-[#F6F5F0] px-4 py-6 text-[#132A1B] sm:mx-0 sm:mt-0 sm:rounded-[32px] sm:border sm:border-[#E6E3DA] sm:p-6 sm:shadow-[0_4px_24px_rgba(19,42,27,0.05)]">
      <div className="space-y-4">
        {/* Header with bold title + recipe count + circular electric-lime + button */}
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-[#132A1B]">Recipes</h1>
            <p className="mt-0.5 text-xs text-[#5B655D]">
              Showing {filtered.length} of {recipes.length}{' '}
              {recipes.length === 1 ? 'recipe' : 'recipes'}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenImportSheet}
            aria-label="Import or add recipe"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-[#C8E64C] text-[#132A1B] shadow-xs transition hover:bg-[#bddb41] active:scale-95"
          >
            <Plus className="h-5 w-5 stroke-[2.5]" />
          </button>
        </div>

        {/* Chef Collection Horizontal Filter Pills */}
        <div
          role="tablist"
          aria-label="Chef collections"
          className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {CHEF_COLLECTION_TABS.map(([key, label]) => {
            const active = collection === key;
            const count = collectionCounts[key];
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCollection(key)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold transition sm:text-sm ${
                  active
                    ? 'bg-[#132A1B] text-white shadow-xs'
                    : 'border border-[#E6E3DA] bg-white text-[#4A564C] hover:border-[#132A1B]/30 hover:text-[#132A1B]'
                }`}
              >
                <span>{label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold tabular-nums ${
                    active ? 'bg-white/20 text-[#D8F94A]' : 'bg-[#F0EFE9] text-[#5B655D]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search + Sort Row */}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7B847D]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search recipes, chefs, cuisines, or tags…"
              aria-label="Search recipes"
              className="w-full rounded-2xl border border-[#E6E3DA] bg-white py-2.5 pl-10 pr-4 text-sm text-[#132A1B] placeholder:text-[#8E9690] shadow-[0_1px_4px_rgba(19,42,27,0.03)] focus:border-[#132A1B] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="recipe-sort"
              className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[#5B655D]"
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
              <span className="sr-only sm:not-sr-only">Sort</span>
            </label>
            <select
              id="recipe-sort"
              aria-label="Sort recipes"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as RecipeSortOption)}
              className="flex-1 rounded-2xl border border-[#E6E3DA] bg-white px-3.5 py-2.5 text-xs font-semibold text-[#132A1B] shadow-[0_1px_4px_rgba(19,42,27,0.03)] focus:border-[#132A1B] focus:outline-none sm:flex-none sm:text-sm"
            >
              {SORT_OPTIONS.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Quick Filters + Optional Cuisine Filter */}
        <div className="flex flex-wrap items-center gap-2">
          {QUICK_FILTER_OPTIONS.map(([key, label]) => {
            const active = quickFilters.includes(key);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => toggleQuickFilter(key)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'bg-[#C8E64C] text-[#132A1B] shadow-xs ring-1 ring-[#132A1B]/15'
                    : 'bg-[#E9E7E0] text-[#4A564C] hover:bg-[#DFE0D6] hover:text-[#132A1B]'
                }`}
              >
                {label}
              </button>
            );
          })}

          {cuisines.length > 0 && (
            <select
              aria-label="Filter by cuisine"
              value={selectedCuisine}
              onChange={(e) => setSelectedCuisine(e.target.value)}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold transition focus:outline-none ${
                selectedCuisine
                  ? 'bg-[#132A1B] text-white'
                  : 'border border-[#E6E3DA] bg-white text-[#4A564C] hover:text-[#132A1B]'
              }`}
            >
              <option value="">All cuisines</option>
              {cuisines.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-semibold text-[#5B655D] transition hover:bg-[#E9E7E0] hover:text-[#132A1B]"
            >
              <X className="h-3.5 w-3.5" />
              Reset
            </button>
          )}
        </div>

        {/* Empty State */}
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-14 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#DCE5B8] text-[#132A1B]">
              {collection === 'imported' ? (
                <Link2 className="h-7 w-7" />
              ) : collection === 'favorites' ? (
                <Heart className="h-7 w-7" />
              ) : (
                <Sparkles className="h-7 w-7" />
              )}
            </div>
            <h2 className="mt-4 text-lg font-bold text-[#132A1B]">
              {collection === 'favorites'
                ? 'No favourites yet'
                : collection === 'imported'
                  ? 'No imported recipes yet'
                  : 'No matching recipes'}
            </h2>
            <p className="mt-1.5 max-w-xs text-sm text-[#5B655D]">
              {collection === 'favorites'
                ? 'Tap the heart on any recipe and it will wait for you here.'
                : collection === 'imported'
                  ? 'Tap the + button to import a recipe link with a Cooking for Engineers table.'
                  : 'Try clearing a filter or searching for another ingredient or chef.'}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="rounded-full border border-[#132A1B]/20 bg-white px-5 py-2.5 text-xs font-bold text-[#132A1B] transition hover:bg-[#EAE8E1]"
                >
                  Clear filters
                </button>
              )}
              {collection === 'imported' && (
                <button
                  type="button"
                  onClick={onOpenImportSheet}
                  className="rounded-full bg-[#C8E64C] px-5 py-2.5 text-xs font-bold text-[#132A1B] transition hover:bg-[#bddb41]"
                >
                  Import a Recipe
                </button>
              )}
            </div>
          </div>
        ) : (
          /* Visual Photo Recipe Cards */
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((r) => {
              const m = metricsByRecipeId[r.id];
              const totalMin = r.prepMin + r.cookMin;
              const safeImageUrl = !failedImages[r.id] ? safeExternalUrl(r.imageUrl) : null;
              const chefBadge = formatChefAttribution(r.inspiredBy);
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

                    {/* Floating Chef Attribution Pill (bottom-left of photo) */}
                    {chefBadge && (
                      <div className="pointer-events-none absolute bottom-2.5 left-3 max-w-[calc(100%-1.5rem)]">
                        <span className="inline-flex max-w-full items-center gap-1 truncate rounded-full bg-[#132A1B]/85 px-2.5 py-1 text-[11px] font-semibold text-[#EEF6C7] shadow-sm backdrop-blur-xs">
                          <ChefHat className="h-3 w-3 shrink-0 text-[#D8F94A]" />
                          <span className="truncate">{chefBadge}</span>
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Card Body */}
                  <div className="flex flex-1 flex-col justify-between p-4">
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {r.cuisine && (
                          <span className="rounded-full bg-[#F0EFE9] px-2.5 py-0.5 text-[11px] font-semibold text-[#132A1B]">
                            {r.cuisine}
                          </span>
                        )}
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

                    <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#F0EFE9] pt-3 text-xs text-[#5B655D]">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Clock className="h-3.5 w-3.5" />
                          {totalMin}m
                        </span>
                        {m && (
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Flame className="h-3.5 w-3.5" />
                            {m.nutritionPerServing.kcal} kcal · {m.nutritionPerServing.proteinG}g P
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => onAddToWeek(r)}
                        aria-label={`Add ${r.title} to this week`}
                        className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#EEF6C7] px-2.5 py-1 text-[11px] font-bold text-[#132A1B] transition hover:bg-[#C8E64C] active:scale-95"
                      >
                        <CalendarPlus className="h-3.5 w-3.5" />
                        <span>Add</span>
                      </button>
                    </div>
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
