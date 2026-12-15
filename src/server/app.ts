import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {
  AISLE_ORDER,
  ALL_ALLERGENS,
  ALL_APPLIANCES,
  ALL_BASE_UNITS,
  ALL_DIETARY_TAGS,
  IRISH_STORES,
  MAX_WEEKLY_BUDGET_EUR,
  MIN_WEEKLY_BUDGET_EUR,
  type Aisle,
  type Allergen,
  type Appliance,
  type BaseUnit,
  type DietaryTag,
  type HouseholdSettings,
  type IngredientCatalogItem,
  type MealPlan,
  type MealPlanDay,
  type NutritionProfile,
  type NutritionTargets,
  type Recipe,
  type RecipeStep,
  type StoreId,
  type StorePrice,
} from '../shared/types.js';
import {
  aggregateShoppingList,
  calculateRecipeMetrics,
  priceKey,
} from '../shared/calculations.js';
import {
  INGREDIENT_BOUNDS,
  slugifyIngredientId,
} from '../shared/ingredientResolution.js';
import { findSwapCandidates, generateWeeklyPlan } from '../shared/planner.js';
import { round2 } from '../shared/units.js';
import { sanitizeVideoTimestampSec } from '../shared/youtube.js';
import { MiseDb } from './db.js';
import {
  createFallbackCatalogItem,
  importRecipeFromUrl,
  isHttpUrl,
  isSafeRecipeImageUrl,
  resolveSafeRecipeImageUrl,
  type FetchPublicHtmlOptions,
  type PinnedHttpRequest,
  type PublicDnsLookup,
} from './urlImporter.js';
import {
  fetchStoreProductDetail,
  refreshStorePricesLive,
  searchStoreProducts,
} from './storeFetcher.js';

export function getMondayIso(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Dublin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = Number(parts.find((p) => p.type === 'year')?.value ?? date.getUTCFullYear());
  const month = Number(parts.find((p) => p.type === 'month')?.value ?? date.getUTCMonth() + 1);
  const dayNum = Number(parts.find((p) => p.type === 'day')?.value ?? date.getUTCDate());
  const d = new Date(Date.UTC(year, month - 1, dayNum));
  const day = d.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().slice(0, 10);
}

export interface CreateAppOptions {
  lookupDns?: PublicDnsLookup;
  requestHttp?: PinnedHttpRequest;
  requestHttps?: PinnedHttpRequest;
}

export function createApp(db: MiseDb, options?: CreateAppOptions) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const sanitizeImageUrl = (
    raw: unknown,
    allowLocalAsset: boolean
  ): Promise<string | undefined> =>
    typeof raw === 'string'
      ? resolveSafeRecipeImageUrl(raw, {
          allowLocalAsset,
          lookupDns: options?.lookupDns,
        })
      : Promise.resolve(undefined);

  const importFetchOptions: FetchPublicHtmlOptions | undefined =
    options?.lookupDns || options?.requestHttp || options?.requestHttps
      ? {
          lookupDns: options.lookupDns,
          requestHttp: options.requestHttp,
          requestHttps: options.requestHttps,
        }
      : undefined;

  const buildMaps = () => {
    const ingredients = db.getIngredients();
    const prices = db.getStorePrices();
    const catalogMap = new Map(ingredients.map((i) => [i.id, i]));
    const priceMap = new Map(prices.map((p) => [priceKey(p.storeId, p.ingredientId), p]));
    return { ingredients, prices, catalogMap, priceMap };
  };

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, app: 'mise', timestamp: new Date().toISOString() });
  });

  const recipeImagesDir = path.resolve(import.meta.dirname, 'assets/recipes');
  app.use('/api/recipe-images', express.static(recipeImagesDir, { maxAge: '7d' }));

  app.use('/api', (req, res, next) => {
    if (!req.path.startsWith('/recipe-images')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  const buildShoppingListForWeek = (weekStart: string) => {
    const plan = db.getMealPlan(weekStart);
    const settings = db.getSettings();
    const { catalogMap, priceMap } = buildMaps();
    const recipesMap = new Map(db.getRecipes().map((r) => [r.id, r]));
    const checkedKeys = db.getCheckedKeys(weekStart);
    return aggregateShoppingList(
      weekStart,
      plan?.days ?? [],
      recipesMap,
      settings.selectedStoreId,
      catalogMap,
      priceMap,
      checkedKeys
    );
  };

  app.get('/api/bootstrap', (_req, res) => {
    const settings = db.getSettings();
    const { ingredients, prices, catalogMap, priceMap } = buildMaps();
    const recipes = db.getRecipes();
    let plans = db.getMealPlans();
    const currentWeek = getMondayIso();

    if (!plans.some((p) => p.weekStart === currentWeek)) {
      const gen = generateWeeklyPlan(recipes, settings, catalogMap, priceMap, [], 42);
      if (gen.ok) {
        const newPlan: MealPlan = {
          id: `plan-${currentWeek}`,
          weekStart: currentWeek,
          storeId: settings.selectedStoreId,
          budgetCapEur: settings.weeklyBudgetEur,
          days: gen.days,
          createdAt: new Date().toISOString(),
        };
        db.saveMealPlan(newPlan);
        plans = db.getMealPlans();
      }
    }

    const metricsByRecipeId = Object.fromEntries(
      recipes.map((r) => [
        r.id,
        calculateRecipeMetrics(r, settings.servings, settings.selectedStoreId, catalogMap, priceMap),
      ])
    );

    res.json({
      stores: IRISH_STORES,
      settings,
      ingredients,
      prices,
      recipes,
      metricsByRecipeId,
      plans,
      currentWeek,
    });
  });

  app.put('/api/settings', (req, res) => {
    const current = db.getSettings();
    const body = (req.body ?? {}) as Partial<HouseholdSettings> & {
      nutritionTargets?: NutritionTargets | null;
    };

    const validDietSet = new Set<string>(ALL_DIETARY_TAGS);
    const validAllergenSet = new Set<string>(ALL_ALLERGENS);
    const validApplianceSet = new Set<string>(ALL_APPLIANCES);

    const parseOptionalBound = (val: unknown, min: number, max: number): number | undefined => {
      if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
      if (val < min || val > max) return undefined;
      return Math.round(val);
    };

    let nutritionTargets: NutritionTargets | undefined = current.nutritionTargets;
    if ('nutritionTargets' in body) {
      if (body.nutritionTargets === null || body.nutritionTargets === undefined) {
        nutritionTargets = undefined;
      } else if (typeof body.nutritionTargets === 'object') {
        const raw = body.nutritionTargets;
        const sanitized: NutritionTargets = {};
        const dailyKcal = parseOptionalBound(raw.dailyKcal, 800, 6000);
        const perMealKcal = parseOptionalBound(raw.perMealKcal, 150, 2500);
        const proteinG = parseOptionalBound(raw.proteinG, 0, 400);
        const carbsG = parseOptionalBound(raw.carbsG, 0, 600);
        const fatG = parseOptionalBound(raw.fatG, 0, 300);
        if (dailyKcal !== undefined) sanitized.dailyKcal = dailyKcal;
        if (perMealKcal !== undefined) sanitized.perMealKcal = perMealKcal;
        if (proteinG !== undefined) sanitized.proteinG = proteinG;
        if (carbsG !== undefined) sanitized.carbsG = carbsG;
        if (fatG !== undefined) sanitized.fatG = fatG;
        nutritionTargets = Object.keys(sanitized).length > 0 ? sanitized : undefined;
      }
    }

    const foodPriorities = Array.isArray(body.foodPriorities)
      ? Array.from(
          new Set(
            body.foodPriorities
              .filter((p): p is string => typeof p === 'string')
              .map((p) => p.trim())
              .filter((p) => p.length > 0 && p.length <= 40)
          )
        ).slice(0, 20)
      : current.foodPriorities ?? [];

    const updated: HouseholdSettings = {
      servings:
        typeof body.servings === 'number' && Number.isFinite(body.servings) && body.servings >= 1 && body.servings <= 12
          ? Math.round(body.servings)
          : current.servings,
      weeklyBudgetEur:
        typeof body.weeklyBudgetEur === 'number' &&
        Number.isFinite(body.weeklyBudgetEur) &&
        body.weeklyBudgetEur >= MIN_WEEKLY_BUDGET_EUR &&
        body.weeklyBudgetEur <= MAX_WEEKLY_BUDGET_EUR
          ? Math.round(body.weeklyBudgetEur * 100) / 100
          : current.weeklyBudgetEur,
      selectedStoreId:
        body.selectedStoreId && IRISH_STORES.some((s) => s.id === body.selectedStoreId)
          ? body.selectedStoreId
          : current.selectedStoreId,
      dietaryPreferences: Array.isArray(body.dietaryPreferences)
        ? (Array.from(new Set(body.dietaryPreferences.filter((d) => validDietSet.has(d)))) as DietaryTag[])
        : current.dietaryPreferences,
      blockedAllergens: Array.isArray(body.blockedAllergens)
        ? (Array.from(new Set(body.blockedAllergens.filter((a) => validAllergenSet.has(a)))) as Allergen[])
        : current.blockedAllergens,
      availableAppliances: Array.isArray(body.availableAppliances)
        ? (Array.from(new Set(body.availableAppliances.filter((a) => validApplianceSet.has(a)))) as Appliance[])
        : current.availableAppliances,
      onboardingCompleted:
        typeof body.onboardingCompleted === 'boolean'
          ? body.onboardingCompleted
          : current.onboardingCompleted,
      nutritionTargets,
      foodPriorities,
      kidFriendly:
        typeof body.kidFriendly === 'boolean' ? body.kidFriendly : Boolean(current.kidFriendly),
    };
    db.saveSettings(updated);
    res.json(updated);
  });

  app.get('/api/recipes', (_req, res) => {
    const settings = db.getSettings();
    const { catalogMap, priceMap } = buildMaps();
    const recipes = db.getRecipes();
    const metricsByRecipeId = Object.fromEntries(
      recipes.map((r) => [
        r.id,
        calculateRecipeMetrics(r, settings.servings, settings.selectedStoreId, catalogMap, priceMap),
      ])
    );
    res.json({ recipes, metricsByRecipeId });
  });

  const sanitizeSteps = (raw: unknown): RecipeStep[] => {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
      .map((s, idx) => {
        const videoTimestampSec = sanitizeVideoTimestampSec(s.videoTimestampSec);
        const durationMin =
          typeof s.durationMin === 'number' && Number.isFinite(s.durationMin) && s.durationMin > 0
            ? Math.round(s.durationMin)
            : undefined;
        const stageIndex =
          typeof s.stageIndex === 'number' && Number.isFinite(s.stageIndex) && s.stageIndex >= 0
            ? Math.floor(s.stageIndex)
            : idx;
        return {
          id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `step-${idx + 1}`,
          stageIndex,
          stageLabel:
            typeof s.stageLabel === 'string' && s.stageLabel.trim()
              ? s.stageLabel.trim()
              : `Step ${idx + 1}`,
          instruction: typeof s.instruction === 'string' ? s.instruction.trim() : '',
          ingredientIds: Array.isArray(s.ingredientIds)
            ? s.ingredientIds.filter((id): id is string => typeof id === 'string')
            : [],
          ...(durationMin !== undefined ? { durationMin } : {}),
          ...(videoTimestampSec !== undefined ? { videoTimestampSec } : {}),
        };
      });
  };

  app.post('/api/recipes', async (req, res) => {
    const body = req.body as Partial<Recipe> & { autoCreateCustomIngredients?: boolean };
    if (!body.title || !body.title.trim()) {
      res.status(400).json({ error: 'Recipe title is required.' });
      return;
    }
    const requestedId = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : undefined;
    if (requestedId && db.getRecipe(requestedId)) {
      res.status(409).json({
        error: 'A recipe with this ID already exists. Update it explicitly instead of overwriting.',
      });
      return;
    }
    const imageUrl = await sanitizeImageUrl(body.imageUrl, true);
    const nowIso = new Date().toISOString();
    const ingredients = Array.isArray(body.ingredients) ? body.ingredients : [];
    if (body.autoCreateCustomIngredients) {
      const existingIds = new Set(db.getIngredients().map((i) => i.id));
      for (const ing of ingredients) {
        if (
          typeof ing?.ingredientId === 'string' &&
          /^custom-[a-z0-9-]{1,48}$/.test(ing.ingredientId) &&
          typeof ing.name === 'string' &&
          ing.name.trim().length > 0 &&
          !existingIds.has(ing.ingredientId)
        ) {
          db.upsertIngredient(
            createFallbackCatalogItem(ing.ingredientId, ing.name.trim(), ing.unit ?? 'g')
          );
          existingIds.add(ing.ingredientId);
        }
      }
    }
    const recipe: Recipe = {
      id: requestedId || `recipe-${crypto.randomBytes(4).toString('hex')}`,
      title: body.title.trim(),
      description: (body.description ?? '').trim(),
      servings: body.servings && body.servings > 0 ? Math.round(body.servings) : 4,
      prepMin: body.prepMin ?? 10,
      cookMin: body.cookMin ?? 20,
      cuisine:
        typeof body.cuisine === 'string' && body.cuisine.trim()
          ? body.cuisine.trim().slice(0, 60)
          : undefined,
      inspiredBy:
        typeof body.inspiredBy === 'string' && body.inspiredBy.trim()
          ? body.inspiredBy.trim().slice(0, 80)
          : undefined,
      sourceUrl: isHttpUrl(body.sourceUrl) ? body.sourceUrl!.trim() : undefined,
      imageUrl,
      isFavorite: Boolean(body.isFavorite),
      dietaryTags: Array.isArray(body.dietaryTags) ? body.dietaryTags : [],
      appliances: Array.isArray(body.appliances) && body.appliances.length > 0 ? body.appliances : ['hob'],
      ingredients,
      steps: sanitizeSteps(body.steps),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.saveRecipe(recipe);
    res.status(201).json(recipe);
  });

  app.put('/api/recipes/:id', async (req, res) => {
    const initial = db.getRecipe(req.params.id);
    if (!initial) {
      res.status(404).json({ error: 'Recipe not found.' });
      return;
    }
    const body = req.body as Partial<Recipe>;
    const resolvedImageUrl =
      body.imageUrl !== undefined ? await sanitizeImageUrl(body.imageUrl, true) : undefined;
    const existing = db.getRecipe(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Recipe not found.' });
      return;
    }
    const updated: Recipe = {
      ...existing,
      ...body,
      id: existing.id,
      cuisine:
        body.cuisine !== undefined
          ? typeof body.cuisine === 'string' && body.cuisine.trim()
            ? body.cuisine.trim().slice(0, 60)
            : undefined
          : existing.cuisine,
      inspiredBy:
        body.inspiredBy !== undefined
          ? typeof body.inspiredBy === 'string' && body.inspiredBy.trim()
            ? body.inspiredBy.trim().slice(0, 80)
            : undefined
          : existing.inspiredBy,
      sourceUrl:
        body.sourceUrl !== undefined
          ? isHttpUrl(body.sourceUrl)
            ? body.sourceUrl.trim()
            : undefined
          : existing.sourceUrl,
      imageUrl: body.imageUrl !== undefined ? resolvedImageUrl : existing.imageUrl,
      steps: body.steps !== undefined ? sanitizeSteps(body.steps) : existing.steps,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };
    db.saveRecipe(updated);
    res.json(updated);
  });

  app.post('/api/recipes/:id/favorite', (req, res) => {
    const existing = db.getRecipe(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Recipe not found.' });
      return;
    }
    const updated: Recipe = {
      ...existing,
      isFavorite: !existing.isFavorite,
      updatedAt: new Date().toISOString(),
    };
    db.saveRecipe(updated);
    res.json(updated);
  });

  app.delete('/api/recipes/:id', (req, res) => {
    const deleted = db.deleteRecipe(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Recipe not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/recipes/import', async (req, res) => {
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const isDraftOnly = Boolean(req.body?.draft);
    if (!url) {
      res.status(400).json({ error: 'Please provide a recipe URL.' });
      return;
    }
    try {
      const catalog = db.getIngredients();
      const result = await importRecipeFromUrl(url, catalog, importFetchOptions);
      if (isDraftOnly) {
        res.status(200).json({
          recipe: result.recipe,
          newIngredientsAdded: result.newCatalogItems.length,
          sourceType: result.sourceType,
          isPartialDraft: result.isPartialDraft,
          importNotice: result.importNotice,
        });
        return;
      }
      for (const item of result.newCatalogItems) {
        db.upsertIngredient(item);
      }
      db.saveRecipe(result.recipe);
      res.status(201).json({
        recipe: result.recipe,
        newIngredientsAdded: result.newCatalogItems.length,
        sourceType: result.sourceType,
        isPartialDraft: result.isPartialDraft,
        importNotice: result.importNotice,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to import recipe from URL.',
      });
    }
  });

  app.post('/api/plans/generate', (req, res) => {
    const settings = db.getSettings();
    const { catalogMap, priceMap } = buildMaps();
    const recipes = db.getRecipes();
    const weekStart =
      typeof req.body?.weekStart === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.weekStart)
        ? req.body.weekStart
        : getMondayIso();
    const keepLocked = req.body?.keepLocked !== false;
    const existingAll = db.getMealPlan(weekStart);
    const existing = keepLocked ? existingAll : null;
    const lockedDays = existing ? existing.days.filter((d) => d.locked) : [];
    const previousUnlockedRecipeIds = existingAll
      ? existingAll.days.filter((d) => !d.locked).map((d) => d.recipeId)
      : [];

    const result = generateWeeklyPlan(
      recipes,
      settings,
      catalogMap,
      priceMap,
      lockedDays,
      Date.now(),
      previousUnlockedRecipeIds
    );

    if (!result.ok) {
      res.status(422).json(result);
      return;
    }

    const plan: MealPlan = {
      id: `plan-${weekStart}`,
      weekStart,
      storeId: settings.selectedStoreId,
      budgetCapEur: settings.weeklyBudgetEur,
      days: result.days,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };
    db.saveMealPlan(plan);
    if (lockedDays.length === 0) {
      db.clearCheckedKeys(weekStart);
    } else {
      const nextSummary = buildShoppingListForWeek(weekStart);
      db.pruneCheckedKeys(weekStart, new Set(nextSummary.items.map((i) => i.key)));
    }
    const shoppingList = buildShoppingListForWeek(weekStart);
    res.json({
      plan,
      totalCostEur: result.totalCostEur,
      remainingBudgetEur: result.remainingBudgetEur,
      shoppingList,
    });
  });

  app.put('/api/plans/:weekStart', (req, res) => {
    const weekStart = req.params.weekStart;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) {
      res.status(400).json({ error: 'Invalid weekStart format. Expected YYYY-MM-DD.' });
      return;
    }

    const rawDays = req.body?.days;
    if (!Array.isArray(rawDays) || rawDays.length !== 7) {
      res.status(400).json({ error: 'A weekly meal plan must contain exactly 7 days (dayIndex 0–6).' });
      return;
    }

    const settings = db.getSettings();
    const { catalogMap, priceMap } = buildMaps();
    const recipesById = new Map(db.getRecipes().map((r) => [r.id, r]));
    const blockedAllergens = new Set(settings.blockedAllergens);
    const availableAppliances = new Set(settings.availableAppliances);
    const requiredDiets = settings.dietaryPreferences;

    const seenDayIndices = new Set<number>();
    const validatedDays: MealPlanDay[] = [];
    let totalCostEur = 0;

    for (const entry of rawDays) {
      if (!entry || typeof entry !== 'object') {
        res.status(400).json({ error: 'Each day entry must be an object.' });
        return;
      }

      const dayIndex = Number((entry as { dayIndex?: unknown }).dayIndex);
      if (!Number.isInteger(dayIndex) || dayIndex < 0 || dayIndex > 6 || seenDayIndices.has(dayIndex)) {
        res.status(400).json({ error: 'Days must cover unique integer dayIndex values 0 through 6.' });
        return;
      }
      seenDayIndices.add(dayIndex);

      const recipeId = typeof (entry as { recipeId?: unknown }).recipeId === 'string'
        ? (entry as { recipeId: string }).recipeId.trim()
        : '';
      if (!recipeId) {
        res.status(400).json({ error: `Day ${dayIndex + 1} is missing a recipeId.` });
        return;
      }

      const rawServings = (entry as { servings?: unknown }).servings;
      const servings =
        rawServings === undefined
          ? settings.servings
          : Number(rawServings);
      if (!Number.isFinite(servings) || servings < 1 || servings > 12) {
        res.status(400).json({ error: `Day ${dayIndex + 1} has invalid servings (expected 1–12).` });
        return;
      }
      const roundedServings = Math.round(servings);

      const recipe = recipesById.get(recipeId);
      if (!recipe) {
        res.status(422).json({ error: `Recipe "${recipeId}" does not exist.` });
        return;
      }

      const metrics = calculateRecipeMetrics(
        recipe,
        roundedServings,
        settings.selectedStoreId,
        catalogMap,
        priceMap
      );

      if (metrics.unknownIngredientIds.length > 0) {
        res.status(422).json({
          error: `"${recipe.title}" has unresolved ingredient(s) (${metrics.unknownIngredientIds.join(', ')}). Match or create them in your catalog before planning.`,
          recipeId: recipe.id,
          unknownIngredientIds: metrics.unknownIngredientIds,
        });
        return;
      }

      const offendingAllergens = metrics.allergens.filter((a) => blockedAllergens.has(a));
      if (offendingAllergens.length > 0) {
        res.status(422).json({
          error: `"${recipe.title}" contains blocked allergen(s): ${offendingAllergens.join(', ')}.`,
          recipeId: recipe.id,
          offendingAllergens,
        });
        return;
      }

      if (requiredDiets.length > 0) {
        const recipeTags = new Set(recipe.dietaryTags);
        const missingDiets = requiredDiets.filter((d) => !recipeTags.has(d));
        if (missingDiets.length > 0) {
          res.status(422).json({
            error: `"${recipe.title}" does not match your dietary preference(s): ${missingDiets.join(', ')}.`,
            recipeId: recipe.id,
          });
          return;
        }
      }

      if (availableAppliances.size > 0 && recipe.appliances.length > 0) {
        const missingAppliances = recipe.appliances.filter((a) => !availableAppliances.has(a));
        if (missingAppliances.length > 0) {
          res.status(422).json({
            error: `"${recipe.title}" requires unavailable appliance(s): ${missingAppliances.join(', ')}.`,
            recipeId: recipe.id,
          });
          return;
        }
      }

      totalCostEur += metrics.totalCostEur;
      validatedDays.push({
        dayIndex,
        recipeId: recipe.id,
        servings: roundedServings,
        locked: Boolean((entry as { locked?: unknown }).locked),
      });
    }

    const roundedTotalCost = round2(totalCostEur);
    if (roundedTotalCost > settings.weeklyBudgetEur + 0.001) {
      res.status(422).json({
        error: `Selected week (€${roundedTotalCost.toFixed(2)}) exceeds your weekly budget cap of €${settings.weeklyBudgetEur.toFixed(2)}.`,
        totalCostEur: roundedTotalCost,
        budgetCapEur: settings.weeklyBudgetEur,
      });
      return;
    }

    validatedDays.sort((a, b) => a.dayIndex - b.dayIndex);
    const existing = db.getMealPlan(weekStart);
    const plan: MealPlan = {
      id: `plan-${weekStart}`,
      weekStart,
      storeId: settings.selectedStoreId,
      budgetCapEur: settings.weeklyBudgetEur,
      days: validatedDays,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };
    db.saveMealPlan(plan);
    const prePruneList = buildShoppingListForWeek(weekStart);
    db.pruneCheckedKeys(weekStart, new Set(prePruneList.items.map((i) => i.key)));
    const shoppingList = buildShoppingListForWeek(weekStart);
    res.json({
      plan,
      totalCostEur: roundedTotalCost,
      remainingBudgetEur: round2(settings.weeklyBudgetEur - roundedTotalCost),
      shoppingList,
    });
  });

  app.get('/api/plans/:weekStart/swap-candidates/:dayIndex', (req, res) => {
    const plan = db.getMealPlan(req.params.weekStart);
    if (!plan) {
      res.status(404).json({ error: 'Meal plan not found.' });
      return;
    }
    const dayIndex = Number(req.params.dayIndex);
    const settings = db.getSettings();
    const { catalogMap, priceMap } = buildMaps();
    const recipes = db.getRecipes();
    const candidates = findSwapCandidates(plan.days, dayIndex, recipes, settings, catalogMap, priceMap);
    res.json({ candidates });
  });

  app.post('/api/plans/:weekStart/swap', (req, res) => {
    const plan = db.getMealPlan(req.params.weekStart);
    if (!plan) {
      res.status(404).json({ error: 'Meal plan not found.' });
      return;
    }
    const dayIndex = Number(req.body?.dayIndex);
    const recipeId = typeof req.body?.recipeId === 'string' ? req.body.recipeId : '';
    const settings = db.getSettings();
    const { catalogMap, priceMap } = buildMaps();
    const recipes = db.getRecipes();

    const candidates = findSwapCandidates(plan.days, dayIndex, recipes, settings, catalogMap, priceMap);
    if (candidates.length === 0) {
      res.status(422).json({
        error: 'No other eligible recipe fits within your weekly budget cap and allergen/dietary filters.',
      });
      return;
    }

    const chosen = recipeId
      ? candidates.find((c) => c.recipe.id === recipeId)
      : candidates[Math.floor(Math.random() * candidates.length)];

    if (!chosen) {
      if (recipeId) {
        const requested = recipes.find((r) => r.id === recipeId);
        if (requested) {
          const reqMetrics = calculateRecipeMetrics(
            requested,
            settings.servings,
            settings.selectedStoreId,
            catalogMap,
            priceMap
          );
          if (reqMetrics.unknownIngredientIds.length > 0) {
            res.status(422).json({
              error: `"${requested.title}" has unresolved ingredient(s) (${reqMetrics.unknownIngredientIds.join(', ')}). Match or create them in your catalog before adding to a week.`,
              recipeId: requested.id,
              unknownIngredientIds: reqMetrics.unknownIngredientIds,
            });
            return;
          }
        }
      }
      res.status(422).json({
        error: 'Selected swap recipe exceeds budget cap or violates dietary/allergen filters.',
      });
      return;
    }

    const updatedPlan: MealPlan = {
      ...plan,
      storeId: settings.selectedStoreId,
      budgetCapEur: settings.weeklyBudgetEur,
      days: plan.days.map((d) =>
        d.dayIndex === dayIndex
          ? { ...d, recipeId: chosen.recipe.id, servings: settings.servings }
          : d
      ),
    };
    db.saveMealPlan(updatedPlan);
    const prePruneList = buildShoppingListForWeek(req.params.weekStart);
    db.pruneCheckedKeys(req.params.weekStart, new Set(prePruneList.items.map((i) => i.key)));
    const shoppingList = buildShoppingListForWeek(req.params.weekStart);
    res.json({ plan: updatedPlan, shoppingList });
  });

  app.post('/api/plans/:weekStart/lock', (req, res) => {
    const plan = db.getMealPlan(req.params.weekStart);
    if (!plan) {
      res.status(404).json({ error: 'Meal plan not found.' });
      return;
    }
    const dayIndex = Number(req.body?.dayIndex);
    const updatedPlan: MealPlan = {
      ...plan,
      days: plan.days.map((d) => (d.dayIndex === dayIndex ? { ...d, locked: !d.locked } : d)),
    };
    db.saveMealPlan(updatedPlan);
    const prePruneList = buildShoppingListForWeek(req.params.weekStart);
    db.pruneCheckedKeys(req.params.weekStart, new Set(prePruneList.items.map((i) => i.key)));
    const shoppingList = buildShoppingListForWeek(req.params.weekStart);
    res.json({ plan: updatedPlan, shoppingList });
  });

  app.get('/api/shopping-list/:weekStart', (req, res) => {
    res.json(buildShoppingListForWeek(req.params.weekStart));
  });

  app.post('/api/shopping-list/:weekStart/check', (req, res) => {
    const itemKey = typeof req.body?.itemKey === 'string' ? req.body.itemKey : '';
    const checked = Boolean(req.body?.checked);
    if (!itemKey) {
      res.status(400).json({ error: 'itemKey is required.' });
      return;
    }
    db.setCheckedKey(req.params.weekStart, itemKey, checked);
    res.json({ ok: true, itemKey, checked });
  });

  app.post('/api/ingredients', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawName = typeof body.name === 'string' ? body.name.trim() : '';
    if (!rawName || rawName.length > 100) {
      res.status(400).json({ error: 'Ingredient name (1–100 characters) is required.' });
      return;
    }

    const validAisleSet = new Set<string>(AISLE_ORDER);
    const aisle = typeof body.aisle === 'string' && validAisleSet.has(body.aisle)
      ? (body.aisle as Aisle)
      : null;
    if (!aisle) {
      res.status(400).json({ error: `Valid aisle is required (${AISLE_ORDER.join(', ')}).` });
      return;
    }

    const validBaseUnitSet = new Set<string>(ALL_BASE_UNITS);
    const baseUnit = typeof body.baseUnit === 'string' && validBaseUnitSet.has(body.baseUnit)
      ? (body.baseUnit as BaseUnit)
      : null;
    if (!baseUnit) {
      res.status(400).json({ error: `Valid baseUnit is required (${ALL_BASE_UNITS.join(', ')}).` });
      return;
    }

    if (!Array.isArray(body.allergens)) {
      res.status(400).json({ error: 'allergens must be an array (use [] to confirm no allergens).' });
      return;
    }
    const validAllergenSet = new Set<string>(ALL_ALLERGENS);
    const allergens: Allergen[] = [];
    for (const rawAllergen of body.allergens) {
      if (typeof rawAllergen !== 'string' || !validAllergenSet.has(rawAllergen)) {
        res.status(400).json({ error: `Unknown allergen "${String(rawAllergen)}".` });
        return;
      }
      if (!allergens.includes(rawAllergen as Allergen)) {
        allergens.push(rawAllergen as Allergen);
      }
    }
    allergens.sort();

    let gramsPerPiece = 100;
    if (body.gramsPerPiece !== undefined) {
      if (
        typeof body.gramsPerPiece !== 'number' ||
        !Number.isFinite(body.gramsPerPiece) ||
        body.gramsPerPiece <= 0 ||
        body.gramsPerPiece > INGREDIENT_BOUNDS.maxGramsPerPiece
      ) {
        res.status(400).json({
          error: `gramsPerPiece must be greater than 0 and at most ${INGREDIENT_BOUNDS.maxGramsPerPiece}.`,
        });
        return;
      }
      gramsPerPiece = Math.round(body.gramsPerPiece * 100) / 100;
    }

    let nutritionPer100: NutritionProfile = { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 };
    if (body.nutritionPer100 !== undefined) {
      if (!body.nutritionPer100 || typeof body.nutritionPer100 !== 'object' || Array.isArray(body.nutritionPer100)) {
        res.status(400).json({ error: 'nutritionPer100 must be an object.' });
        return;
      }
      const rawNutr = body.nutritionPer100 as Record<string, unknown>;
      const parseNutr = (val: unknown, max: number): number | null => {
        if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val > max) return null;
        return Math.round(val * 10) / 10;
      };
      const kcal = parseNutr(rawNutr.kcal, INGREDIENT_BOUNDS.maxKcalPer100);
      const proteinG = parseNutr(rawNutr.proteinG, INGREDIENT_BOUNDS.maxMacroGPer100);
      const carbsG = parseNutr(rawNutr.carbsG, INGREDIENT_BOUNDS.maxMacroGPer100);
      const fatG = parseNutr(rawNutr.fatG, INGREDIENT_BOUNDS.maxMacroGPer100);
      const fiberG = parseNutr(rawNutr.fiberG, INGREDIENT_BOUNDS.maxMacroGPer100);
      if (kcal === null || proteinG === null || carbsG === null || fatG === null || fiberG === null) {
        res.status(400).json({ error: 'nutritionPer100 fields must be finite non-negative numbers within valid per-100g bounds.' });
        return;
      }
      nutritionPer100 = { kcal: Math.round(kcal), proteinG, carbsG, fatG, fiberG };
    }

    let requestedId: string | null = null;
    if (body.id !== undefined) {
      const rawId = typeof body.id === 'string' ? body.id.trim() : '';
      if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(rawId)) {
        res.status(400).json({ error: 'Ingredient id must match /^[a-z0-9][a-z0-9-]{0,63}$/.' });
        return;
      }
      if (db.getIngredient(rawId)) {
        res.status(409).json({ error: `Ingredient "${rawId}" already exists in the local catalog.` });
        return;
      }
      requestedId = rawId;
    }

    let pendingPrice: Omit<StorePrice, 'ingredientId'> | undefined;
    if (body.initialPrice !== undefined && body.initialPrice !== null) {
      if (typeof body.initialPrice !== 'object' || Array.isArray(body.initialPrice)) {
        res.status(400).json({ error: 'initialPrice must be an object.' });
        return;
      }
      const rawPrice = body.initialPrice as Record<string, unknown>;
      const storeId = typeof rawPrice.storeId === 'string' ? (rawPrice.storeId as StoreId) : null;
      if (!storeId || !IRISH_STORES.some((s) => s.id === storeId)) {
        res.status(400).json({ error: 'initialPrice.storeId must be a valid Irish store.' });
        return;
      }
      if (
        typeof rawPrice.priceEur !== 'number' ||
        !Number.isFinite(rawPrice.priceEur) ||
        rawPrice.priceEur <= 0 ||
        rawPrice.priceEur > INGREDIENT_BOUNDS.maxStorePriceEur
      ) {
        res.status(400).json({
          error: `initialPrice.priceEur must be a number greater than 0 and at most ${INGREDIENT_BOUNDS.maxStorePriceEur}.`,
        });
        return;
      }
      const roundedPriceEur = Math.round(rawPrice.priceEur * 100) / 100;
      if (roundedPriceEur <= 0) {
        res.status(400).json({
          error: `initialPrice.priceEur must be at least €0.01 and at most €${INGREDIENT_BOUNDS.maxStorePriceEur}.`,
        });
        return;
      }
      if (
        typeof rawPrice.packSize !== 'number' ||
        !Number.isFinite(rawPrice.packSize) ||
        rawPrice.packSize <= 0 ||
        rawPrice.packSize > INGREDIENT_BOUNDS.maxPackSize
      ) {
        res.status(400).json({
          error: `initialPrice.packSize must be greater than 0 and at most ${INGREDIENT_BOUNDS.maxPackSize}.`,
        });
        return;
      }
      const packSize = rawPrice.packSize;
      const packUnit =
        rawPrice.packUnit !== undefined
          ? typeof rawPrice.packUnit === 'string' && validBaseUnitSet.has(rawPrice.packUnit)
            ? (rawPrice.packUnit as BaseUnit)
            : null
          : baseUnit;
      if (!packUnit || packUnit !== baseUnit) {
        res.status(400).json({ error: `initialPrice.packUnit must match baseUnit (${baseUnit}).` });
        return;
      }
      const sku =
        typeof rawPrice.sku === 'string' && rawPrice.sku.trim()
          ? rawPrice.sku.trim().slice(0, 80)
          : undefined;
      const safeImageUrl = await sanitizeImageUrl(rawPrice.imageUrl, false);
      pendingPrice = {
        storeId,
        packSize: Math.round(packSize * 100) / 100,
        packUnit,
        priceEur: roundedPriceEur,
        productName:
          typeof rawPrice.productName === 'string' && rawPrice.productName.trim()
            ? rawPrice.productName.trim().slice(0, 160)
            : rawName,
        brand:
          typeof rawPrice.brand === 'string' && rawPrice.brand.trim()
            ? rawPrice.brand.trim().slice(0, 80)
            : undefined,
        sku,
        imageUrl: safeImageUrl,
        pricePerUnit:
          typeof rawPrice.pricePerUnit === 'string' && rawPrice.pricePerUnit.trim()
            ? rawPrice.pricePerUnit.trim().slice(0, 40)
            : undefined,
        nutritionPer100: body.nutritionPer100 !== undefined ? nutritionPer100 : undefined,
        productUrl:
          typeof rawPrice.productUrl === 'string' && isSafeRecipeImageUrl(rawPrice.productUrl, false)
            ? rawPrice.productUrl.trim()
            : undefined,
        source: sku && rawPrice.source === 'live' ? 'live' : 'local',
        updatedAt: new Date().toISOString(),
      };
    }

    let ingredientId: string;
    if (requestedId !== null) {
      if (db.getIngredient(requestedId)) {
        res.status(409).json({ error: `Ingredient "${requestedId}" already exists in the local catalog.` });
        return;
      }
      ingredientId = requestedId;
    } else {
      const baseSlug = slugifyIngredientId(rawName);
      ingredientId = baseSlug;
      while (db.getIngredient(ingredientId)) {
        ingredientId = `${baseSlug.slice(0, 56)}-${crypto.randomBytes(2).toString('hex')}`;
      }
    }

    const storePrice: StorePrice | undefined = pendingPrice
      ? { ...pendingPrice, ingredientId }
      : undefined;

    const ingredient: IngredientCatalogItem = {
      id: ingredientId,
      name: rawName,
      aisle,
      baseUnit,
      gramsPerPiece,
      nutritionPer100,
      allergens,
    };

    db.createIngredientWithOptionalPrice(ingredient, storePrice);
    res.status(201).json({ ingredient, storePrice: storePrice ?? null });
  });

  app.put('/api/stores/:storeId/prices/:ingredientId', (req, res) => {
    const storeId = req.params.storeId as StoreId;
    const ingredientId = req.params.ingredientId;
    if (!IRISH_STORES.some((s) => s.id === storeId)) {
      res.status(400).json({ error: 'Unknown storeId.' });
      return;
    }
    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
    const rawPriceEur = body.priceEur;
    const rawPackSize = body.packSize;
    if (
      typeof rawPriceEur !== 'number' ||
      !Number.isFinite(rawPriceEur) ||
      rawPriceEur <= 0 ||
      rawPriceEur > INGREDIENT_BOUNDS.maxStorePriceEur
    ) {
      res.status(400).json({
        error: `priceEur must be a number greater than 0 and at most ${INGREDIENT_BOUNDS.maxStorePriceEur}.`,
      });
      return;
    }
    const roundedPriceEur = Math.round(rawPriceEur * 100) / 100;
    if (roundedPriceEur <= 0) {
      res.status(400).json({
        error: `priceEur must be at least €0.01 and at most €${INGREDIENT_BOUNDS.maxStorePriceEur}.`,
      });
      return;
    }
    if (
      typeof rawPackSize !== 'number' ||
      !Number.isFinite(rawPackSize) ||
      rawPackSize <= 0 ||
      rawPackSize > INGREDIENT_BOUNDS.maxPackSize
    ) {
      res.status(400).json({
        error: `packSize must be a number greater than 0 and at most ${INGREDIENT_BOUNDS.maxPackSize}.`,
      });
      return;
    }
    const validBaseUnitSet = new Set<string>(ALL_BASE_UNITS);
    if (
      body.packUnit !== undefined &&
      (typeof body.packUnit !== 'string' || !validBaseUnitSet.has(body.packUnit))
    ) {
      res.status(400).json({
        error: `packUnit must be one of ${ALL_BASE_UNITS.join(', ')}.`,
      });
      return;
    }
    const existing = db.getStorePrices(storeId).find((p) => p.ingredientId === ingredientId);
    const packUnit: BaseUnit =
      body.packUnit !== undefined ? (body.packUnit as BaseUnit) : existing?.packUnit ?? 'g';
    const updated: StorePrice = {
      storeId,
      ingredientId,
      packSize: rawPackSize,
      packUnit,
      priceEur: roundedPriceEur,
      productName:
        typeof body.productName === 'string' && body.productName.trim()
          ? body.productName.trim()
          : existing?.productName ?? ingredientId,
      brand:
        typeof body.brand === 'string' && body.brand.trim()
          ? body.brand.trim()
          : existing?.brand,
      sku: existing?.sku,
      imageUrl: existing?.imageUrl,
      pricePerUnit: existing?.pricePerUnit,
      nutritionPer100: existing?.nutritionPer100,
      productUrl: existing?.productUrl,
      source: 'local',
      updatedAt: new Date().toISOString(),
    };
    db.upsertStorePrice(updated);
    res.json(updated);
  });

  app.get('/api/stores/:storeId/search', async (req, res) => {
    const storeId = req.params.storeId as StoreId;
    if (!IRISH_STORES.some((s) => s.id === storeId)) {
      res.status(400).json({ error: 'Unknown storeId.' });
      return;
    }
    const q = String(req.query.q ?? '').trim();
    if (!q || q.length > 120) {
      res.status(400).json({ error: 'Query parameter q (1-120 chars) is required.' });
      return;
    }
    const ingredientId = typeof req.query.ingredientId === 'string' ? req.query.ingredientId : undefined;
    const { catalogMap } = buildMaps();
    const ingredient = ingredientId ? catalogMap.get(ingredientId) : undefined;
    const products = await searchStoreProducts(storeId, q, ingredient, 12);
    const sanitizedProducts = await Promise.all(
      products.map(async (product) => ({
        ...product,
        imageUrl: await sanitizeImageUrl(product.imageUrl, false),
      }))
    );
    res.json({ storeId, query: q, products: sanitizedProducts });
  });

  app.post('/api/stores/:storeId/prices/:ingredientId/link-product', async (req, res) => {
    const storeId = req.params.storeId as StoreId;
    const ingredientId = req.params.ingredientId;
    if (!IRISH_STORES.some((s) => s.id === storeId)) {
      res.status(400).json({ error: 'Unknown storeId.' });
      return;
    }
    const sku = String(req.body?.sku ?? '').trim();
    if (!sku) {
      res.status(400).json({ error: 'sku is required.' });
      return;
    }
    const { catalogMap } = buildMaps();
    const ingredient = catalogMap.get(ingredientId);
    if (!ingredient) {
      res.status(404).json({ error: 'Ingredient not found.' });
      return;
    }
    const detail = await fetchStoreProductDetail(storeId, sku, ingredient);
    if (!detail) {
      res.status(404).json({ error: 'Could not fetch product details from store.' });
      return;
    }
    const safeImageUrl = await sanitizeImageUrl(detail.imageUrl, false);
    const nowIso = new Date().toISOString();
    const updated: StorePrice = {
      storeId,
      ingredientId,
      packSize: detail.packSize,
      packUnit: detail.packUnit,
      priceEur: detail.priceEur,
      productName: detail.name,
      brand: detail.brand,
      sku: detail.sku,
      imageUrl: safeImageUrl,
      pricePerUnit: detail.pricePerUnit,
      nutritionPer100: detail.nutritionPer100,
      productUrl: detail.productUrl,
      source: 'live',
      updatedAt: nowIso,
    };
    db.upsertStorePrice(updated);
    if (detail.nutritionPer100) {
      db.upsertIngredient({ ...ingredient, nutritionPer100: detail.nutritionPer100 });
    }
    res.json(updated);
  });

  app.post('/api/stores/:storeId/refresh', async (req, res) => {
    const storeId = req.params.storeId as StoreId;
    if (!IRISH_STORES.some((s) => s.id === storeId)) {
      res.status(400).json({ error: 'Unknown storeId.' });
      return;
    }
    const { ingredients, priceMap } = buildMaps();
    const result = await refreshStorePricesLive(
      storeId,
      ingredients,
      priceMap,
      async (updated) => {
        const safeImageUrl = await sanitizeImageUrl(updated.imageUrl, false);
        db.upsertStorePrice({ ...updated, imageUrl: safeImageUrl });
      },
      100,
      (ing, nutrition) => db.upsertIngredient({ ...ing, nutritionPer100: nutrition })
    );
    res.json(result);
  });

  const cwdClientDist = path.resolve(process.cwd(), 'dist/client');
  const localClientDist = path.resolve(import.meta.dirname, '../../dist/client');
  const clientDist = fs.existsSync(cwdClientDist) ? cwdClientDist : localClientDist;
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[mise] Unhandled route error:', err);
    if (res.headersSent) return;
    res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error.' });
  });

  return app;
}
