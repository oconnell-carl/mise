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
  classifyCreatorGroup,
  extractChefs,
  extractCuisines,
  formatChefAttribution,
  formatKcalDisplay,
  matchesCollection,
  queryRecipes,
  safeExternalUrl,
  type RecipeCollection,
  type RecipeQuickFilter,
  type RecipeSortOption,
} from '../recipeDisplay.js';
import { RecipeThumbnail } from './RecipeThumbnail.js';
import { PrimaryButton } from './ui/index.js';

interface Props {
  recipes: Recipe[];
  metricsByRecipeId: Record<string, RecipeMetrics>;
  onSelectRecipe: (id: string) => void;
  onToggleFavorite: (id: string) => Promise<void>;
  onAddToWeek: (recipe: Recipe) => void;
  onOpenImportSheet: () => void;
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
  const [selectedChef, setSelectedChef] = useState<string>('');
  const [quickFilters, setQuickFilters] = useState<RecipeQuickFilter[]>([]);
  const [selectedCuisine, setSelectedCuisine] = useState<string>('');
  const [sortBy, setSortBy] = useState<RecipeSortOption>('featured');
  const [search, setSearch] = useState('');
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const cuisines = useMemo(() => extractCuisines(recipes), [recipes]);
  const chefs = useMemo(() => extractChefs(recipes), [recipes]);
  const chefsByGroup = useMemo(
    () => ({
      chefs: chefs.filter((c) => c.group === 'chefs'),
      sites: chefs.filter((c) => c.group === 'sites'),
      classics: chefs.filter((c) => c.group === 'classics'),
    }),
    [chefs]
  );

  const collectionCounts = useMemo(() => {
    const counts: Record<RecipeCollection, number> = {
      all: recipes.length,
      chefs: 0,
      sites: 0,
      classics: 0,
      favorites: 0,
      imported: 0,
    };
    for (const r of recipes) {
      if (matchesCollection(r, 'chefs')) counts.chefs++;
      if (matchesCollection(r, 'sites')) counts.sites++;
      if (matchesCollection(r, 'classics')) counts.classics++;
      if (matchesCollection(r, 'favorites')) counts.favorites++;
      if (matchesCollection(r, 'imported')) counts.imported++;
    }
    return counts;
  }, [recipes]);

  const handleSelectCollection = (next: RecipeCollection) => {
    setCollection(next);
    if (
      selectedChef &&
      (next === 'chefs' || next === 'sites' || next === 'classics') &&
      classifyCreatorGroup(selectedChef) !== next
    ) {
      setSelectedChef('');
    }
  };

  const filtered = useMemo(
    () =>
      queryRecipes(
        recipes,
        {
          collection,
          chef: selectedChef || null,
          quickFilters,
          cuisine: selectedCuisine || null,
          searchQuery: search,
          sortBy,
        },
        metricsByRecipeId
      ),
    [recipes, collection, selectedChef, quickFilters, selectedCuisine, search, sortBy, metricsByRecipeId]
  );

  const toggleQuickFilter = (qf: RecipeQuickFilter) => {
    setQuickFilters((prev) =>
      prev.includes(qf) ? prev.filter((item) => item !== qf) : [...prev, qf]
    );
  };

  const hasActiveFilters =
    collection !== 'all' ||
    selectedChef !== '' ||
    quickFilters.length > 0 ||
    selectedCuisine !== '' ||
    search.trim() !== '' ||
    sortBy !== 'featured';

  const resetFilters = () => {
    setCollection('all');
    setSelectedChef('');
    setQuickFilters([]);
    setSelectedCuisine('');
    setSearch('');
    setSortBy('featured');
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight text-ink">Recipes</h1>
          <p className="mt-0.5 text-xs tabular-nums text-umber">
            Showing {filtered.length} of {recipes.length}{' '}
            {recipes.length === 1 ? 'recipe' : 'recipes'}
          </p>
        </div>
        <PrimaryButton size="md" onClick={onOpenImportSheet} aria-label="Import or add recipe">
          <Plus className="h-4 w-4 stroke-[2]" />
          <span>Add recipe</span>
        </PrimaryButton>
      </div>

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
              onClick={() => handleSelectCollection(key)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper sm:text-sm ${
                active
                  ? 'bg-ink text-ivory shadow-[var(--shadow-card)]'
                  : 'border border-rule bg-ivory text-umber hover:border-ink/25 hover:text-ink'
              }`}
            >
              <span>{label}</span>
              <span
                className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                  active ? 'bg-ivory/10 text-copper-light' : 'bg-stone text-ash'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 stroke-[1.5] text-ash" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search recipes, chefs, cuisines, or tags…"
            aria-label="Search recipes"
            className="h-10 w-full rounded-xl border border-rule bg-ivory pl-10 pr-4 text-sm text-ink shadow-[var(--shadow-card)] placeholder:text-ash focus:border-ink focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-2">
          <label
            htmlFor="recipe-sort"
            className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-umber"
          >
            <ArrowUpDown className="h-3.5 w-3.5 stroke-[1.5]" />
            <span className="sr-only sm:not-sr-only">Sort</span>
          </label>
          <select
            id="recipe-sort"
            aria-label="Sort recipes"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as RecipeSortOption)}
            className="h-10 flex-1 rounded-xl border border-rule bg-ivory px-3 text-xs font-medium text-ink shadow-[var(--shadow-card)] focus:border-ink focus:outline-none sm:flex-none sm:text-sm"
          >
            {SORT_OPTIONS.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {QUICK_FILTER_OPTIONS.map(([key, label]) => {
          const active = quickFilters.includes(key);
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              onClick={() => toggleQuickFilter(key)}
              className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper ${
                active
                  ? 'bg-copper-soft text-copper ring-1 ring-copper/20'
                  : 'bg-stone text-umber hover:bg-rule/60 hover:text-ink'
              }`}
            >
              {label}
            </button>
          );
        })}

        {chefs.length > 0 && (
          <select
            aria-label="Filter by chef or site"
            value={selectedChef}
            onChange={(e) => {
              const nextChef = e.target.value;
              setSelectedChef(nextChef);
              if (
                nextChef &&
                (collection === 'chefs' || collection === 'sites' || collection === 'classics') &&
                classifyCreatorGroup(nextChef) !== collection
              ) {
                setCollection('all');
              }
            }}
            className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 focus:border-ink focus:outline-none ${
              selectedChef
                ? 'bg-ink text-ivory'
                : 'border border-rule bg-ivory text-umber hover:text-ink'
            }`}
          >
            <option value="">All chefs &amp; sites</option>
            {chefsByGroup.chefs.length > 0 && (
              <optgroup label="TV &amp; Social Chefs">
                {chefsByGroup.chefs.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name} ({c.count})
                  </option>
                ))}
              </optgroup>
            )}
            {chefsByGroup.sites.length > 0 && (
              <optgroup label="Top Recipe Sites">
                {chefsByGroup.sites.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name} ({c.count})
                  </option>
                ))}
              </optgroup>
            )}
            {chefsByGroup.classics.length > 0 && (
              <optgroup label="House Collection">
                {chefsByGroup.classics.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name} ({c.count})
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        )}

        {cuisines.length > 0 && (
          <select
            aria-label="Filter by cuisine"
            value={selectedCuisine}
            onChange={(e) => setSelectedCuisine(e.target.value)}
            className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 focus:border-ink focus:outline-none ${
              selectedCuisine
                ? 'bg-ink text-ivory'
                : 'border border-rule bg-ivory text-umber hover:text-ink'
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
            className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-umber transition-colors duration-150 hover:bg-stone hover:text-ink"
          >
            <X className="h-3.5 w-3.5 stroke-[1.5]" />
            Reset
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-rule bg-ivory px-6 py-14 text-center shadow-[var(--shadow-card)]">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-rule bg-linen text-umber">
            {collection === 'imported' ? (
              <Link2 className="h-5 w-5 stroke-[1.5]" />
            ) : collection === 'favorites' ? (
              <Heart className="h-5 w-5 stroke-[1.5]" />
            ) : (
              <Sparkles className="h-5 w-5 stroke-[1.5]" />
            )}
          </div>
          <h2 className="mt-4 font-display text-xl font-medium text-ink">
            {collection === 'favorites'
              ? 'No favourites yet'
              : collection === 'imported'
                ? 'No imported recipes yet'
                : 'No matching recipes'}
          </h2>
          <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-umber">
            {collection === 'favorites'
              ? 'Tap the heart on any recipe and it will wait for you here.'
              : collection === 'imported'
                ? 'Import any public recipe URL to build a Cooking for Engineers table automatically.'
                : 'Try clearing a filter or searching for another ingredient or chef.'}
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="rounded-xl border border-rule bg-ivory px-4 py-2 text-xs font-medium text-ink transition-colors duration-150 hover:bg-stone"
              >
                Clear filters
              </button>
            )}
            {collection === 'imported' && (
              <PrimaryButton size="md" onClick={onOpenImportSheet}>
                Import a recipe
              </PrimaryButton>
            )}
          </div>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((r) => {
            const m = metricsByRecipeId[r.id];
            const totalMin = r.prepMin + r.cookMin;
            const safeImageUrl = !failedImages[r.id] ? safeExternalUrl(r.imageUrl) : null;
            const chefBadge = formatChefAttribution(r.inspiredBy);
            return (
              <article
                key={r.id}
                className="group flex flex-col overflow-hidden rounded-2xl border border-rule bg-ivory shadow-[var(--shadow-card)] transition-[border-color,box-shadow] duration-150 hover:border-ink/25 hover:shadow-[var(--shadow-raised)]"
              >
                <div className="relative h-44 w-full overflow-hidden border-b border-rule/70">
                  <button
                    type="button"
                    onClick={() => onSelectRecipe(r.id)}
                    className="block h-full w-full text-left focus:outline-none"
                    aria-label={`Open ${r.title}`}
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
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                      />
                    ) : (
                      <RecipeThumbnail recipe={r} className="h-full w-full rounded-none border-0" />
                    )}
                  </button>

                  <div className="pointer-events-none absolute inset-x-3 top-3 flex items-center justify-between gap-2">
                    {m ? (
                      <span className="rounded-lg border border-rule/80 bg-ivory/95 px-2.5 py-1 text-xs font-semibold tabular-nums text-ink shadow-[var(--shadow-card)] backdrop-blur-xs">
                        {formatEur(m.costPerServingEur)} pp
                      </span>
                    ) : (
                      <span />
                    )}
                    <button
                      type="button"
                      onClick={() => onToggleFavorite(r.id)}
                      aria-label={r.isFavorite ? 'Remove from favourites' : 'Add to favourites'}
                      className="pointer-events-auto flex h-8 w-8 items-center justify-center rounded-lg border border-rule/80 bg-ivory/95 text-ink shadow-[var(--shadow-card)] backdrop-blur-xs transition-colors duration-150 hover:bg-ivory active:scale-95"
                    >
                      <Heart
                        className={`h-4 w-4 stroke-[1.75] ${
                          r.isFavorite ? 'fill-copper text-copper' : 'text-ink'
                        }`}
                      />
                    </button>
                  </div>

                  {chefBadge && (
                    <div className="pointer-events-none absolute bottom-2.5 left-3 max-w-[calc(100%-1.5rem)]">
                      <span className="inline-flex max-w-full items-center gap-1 truncate rounded-lg bg-ink/90 px-2.5 py-1 text-[11px] font-medium text-ivory shadow-[var(--shadow-card)] backdrop-blur-xs">
                        <ChefHat className="h-3 w-3 shrink-0 stroke-[1.75] text-copper-light" />
                        <span className="truncate">{chefBadge}</span>
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex flex-1 flex-col justify-between p-4">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {m && m.unknownIngredientIds.length > 0 && (
                        <span className="rounded-md border border-saffron/40 bg-saffron-soft px-2 py-0.5 text-[11px] font-semibold text-ink">
                          {m.unknownIngredientIds.length} unresolved
                        </span>
                      )}
                      {r.cuisine && (
                        <span className="rounded-md bg-stone px-2 py-0.5 text-[11px] font-medium text-umber">
                          {r.cuisine}
                        </span>
                      )}
                      {totalMin > 0 && totalMin <= 30 && (
                        <span className="rounded-md bg-herb-soft px-2 py-0.5 text-[11px] font-medium text-herb">
                          Quick prep
                        </span>
                      )}
                      {r.sourceUrl && (
                        <span className="rounded-md bg-stone px-2 py-0.5 text-[11px] font-medium text-umber">
                          Imported
                        </span>
                      )}
                      {r.dietaryTags.slice(0, 2).map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md bg-herb-soft px-2 py-0.5 text-[11px] font-medium capitalize text-herb"
                        >
                          {tag.replace(/-/g, ' ')}
                        </span>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => onSelectRecipe(r.id)}
                      className="block text-left font-display text-lg font-medium leading-snug text-ink transition-colors duration-150 hover:text-copper"
                    >
                      {r.title}
                    </button>
                    {r.description && (
                      <p className="line-clamp-2 text-xs leading-relaxed text-umber">
                        {r.description}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-rule/70 pt-3 text-xs tabular-nums text-umber">
                    <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5 stroke-[1.5] text-ash" />
                        {totalMin}m
                      </span>
                      {m && (
                        <span className="inline-flex items-center gap-1">
                          <Flame className="h-3.5 w-3.5 stroke-[1.5] text-ash" />
                          {formatKcalDisplay(
                            m.nutritionPerServing.kcal,
                            m.estimatedNutritionIngredientIds.length > 0
                          )}{' '}
                          · {m.nutritionPerServing.proteinG}g P
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => onAddToWeek(r)}
                      aria-label={`Add ${r.title} to this week`}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-copper-soft px-2.5 py-1.5 text-[11px] font-semibold text-copper transition-colors duration-150 hover:bg-copper hover:text-ivory active:scale-95"
                    >
                      <CalendarPlus className="h-3.5 w-3.5 stroke-[1.75]" />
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
  );
}
