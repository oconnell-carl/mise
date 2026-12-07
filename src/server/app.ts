import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {
  IRISH_STORES,
  type HouseholdSettings,
  type MealPlan,
  type Recipe,
  type StoreId,
  type StorePrice,
} from '../shared/types.js';
import {
  aggregateShoppingList,
  calculateRecipeMetrics,
  priceKey,
} from '../shared/calculations.js';
import { findSwapCandidates, generateWeeklyPlan } from '../shared/planner.js';
import { MiseDb } from './db.js';
import { importRecipeFromUrl, isHttpUrl, isSafeRecipeImageUrl } from './urlImporter.js';
import {
  fetchStoreProductDetail,
  refreshStorePricesLive,
  searchStoreProducts,
} from './storeFetcher.js';

export function getMondayIso(date = new Date()): string {
  // Compute local calendar date in Europe/Dublin so IST summer midnight does not drift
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

export function createApp(db: MiseDb) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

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

  // Locally bundled recipe photos (zero runtime third-party requests)
  const recipeImagesDir = path.resolve(import.meta.dirname, 'assets/recipes');
  app.use('/api/recipe-images', express.static(recipeImagesDir, { maxAge: '7d' }));

  // Full initial state for the UI
  app.get('/api/bootstrap', (_req, res) => {
    const settings = db.getSettings();
    const { ingredients, prices, catalogMap, priceMap } = buildMaps();
    const recipes = db.getRecipes();
    let plans = db.getMealPlans();
    const currentWeek = getMondayIso();

    // Auto-create an initial week plan on first launch so the app is immediately useful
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

  // Update household settings (servings, budget cap, store, dietary, allergens, appliances)
  app.put('/api/settings', (req, res) => {
    const current = db.getSettings();
    const body = req.body as Partial<HouseholdSettings>;
    const updated: HouseholdSettings = {
      servings: typeof body.servings === 'number' && body.servings >= 1 && body.servings <= 12 ? Math.round(body.servings) : current.servings,
      weeklyBudgetEur:
        typeof body.weeklyBudgetEur === 'number' && body.weeklyBudgetEur >= 10 && body.weeklyBudgetEur <= 1000
          ? Math.round(body.weeklyBudgetEur * 100) / 100
          : current.weeklyBudgetEur,
      selectedStoreId:
        body.selectedStoreId && IRISH_STORES.some((s) => s.id === body.selectedStoreId)
          ? body.selectedStoreId
          : current.selectedStoreId,
      dietaryPreferences: Array.isArray(body.dietaryPreferences)
        ? body.dietaryPreferences
        : current.dietaryPreferences,
      blockedAllergens: Array.isArray(body.blockedAllergens)
        ? body.blockedAllergens
        : current.blockedAllergens,
      availableAppliances: Array.isArray(body.availableAppliances)
        ? body.availableAppliances
        : current.availableAppliances,
    };
    db.saveSettings(updated);
    res.json(updated);
  });

  // Recipes CRUD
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

  app.post('/api/recipes', (req, res) => {
    const body = req.body as Partial<Recipe>;
    if (!body.title || !body.title.trim()) {
      res.status(400).json({ error: 'Recipe title is required.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const recipe: Recipe = {
      id: body.id || `recipe-${crypto.randomBytes(4).toString('hex')}`,
      title: body.title.trim(),
      description: (body.description ?? '').trim(),
      servings: body.servings && body.servings > 0 ? Math.round(body.servings) : 4,
      prepMin: body.prepMin ?? 10,
      cookMin: body.cookMin ?? 20,
      sourceUrl: isHttpUrl(body.sourceUrl) ? body.sourceUrl!.trim() : undefined,
      imageUrl: isSafeRecipeImageUrl(body.imageUrl) ? body.imageUrl!.trim() : undefined,
      isFavorite: Boolean(body.isFavorite),
      dietaryTags: Array.isArray(body.dietaryTags) ? body.dietaryTags : [],
      appliances: Array.isArray(body.appliances) && body.appliances.length > 0 ? body.appliances : ['hob'],
      ingredients: Array.isArray(body.ingredients) ? body.ingredients : [],
      steps: Array.isArray(body.steps) ? body.steps : [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.saveRecipe(recipe);
    res.status(201).json(recipe);
  });

  app.put('/api/recipes/:id', (req, res) => {
    const existing = db.getRecipe(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Recipe not found.' });
      return;
    }
    const body = req.body as Partial<Recipe>;
    const updated: Recipe = {
      ...existing,
      ...body,
      id: existing.id,
      sourceUrl:
        body.sourceUrl !== undefined
          ? isHttpUrl(body.sourceUrl)
            ? body.sourceUrl.trim()
            : undefined
          : existing.sourceUrl,
      imageUrl:
        body.imageUrl !== undefined
          ? isSafeRecipeImageUrl(body.imageUrl)
            ? body.imageUrl.trim()
            : undefined
          : existing.imageUrl,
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

  // External recipe URL import (read-only public fetch with SSRF protection)
  app.post('/api/recipes/import', async (req, res) => {
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!url) {
      res.status(400).json({ error: 'Please provide a recipe URL.' });
      return;
    }
    try {
      const catalog = db.getIngredients();
      const { recipe, newCatalogItems } = await importRecipeFromUrl(url, catalog);
      for (const item of newCatalogItems) {
        db.upsertIngredient(item);
      }
      db.saveRecipe(recipe);
      res.status(201).json({ recipe, newIngredientsAdded: newCatalogItems.length });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to import recipe from URL.',
      });
    }
  });

  // Weekly Meal Planner
  app.post('/api/plans/generate', (req, res) => {
    const settings = db.getSettings();
    const { catalogMap, priceMap } = buildMaps();
    const recipes = db.getRecipes();
    const weekStart =
      typeof req.body?.weekStart === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.weekStart)
        ? req.body.weekStart
        : getMondayIso();
    const keepLocked = req.body?.keepLocked !== false;
    const existing = keepLocked ? db.getMealPlan(weekStart) : null;
    const lockedDays = existing ? existing.days.filter((d) => d.locked) : [];

    const result = generateWeeklyPlan(
      recipes,
      settings,
      catalogMap,
      priceMap,
      lockedDays,
      Date.now()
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
    res.json({ plan, totalCostEur: result.totalCostEur, remainingBudgetEur: result.remainingBudgetEur });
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
    res.json({ plan: updatedPlan });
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
    res.json({ plan: updatedPlan });
  });

  // Shopping list
  app.get('/api/shopping-list/:weekStart', (req, res) => {
    const plan = db.getMealPlan(req.params.weekStart);
    const settings = db.getSettings();
    const { catalogMap, priceMap } = buildMaps();
    const recipesMap = new Map(db.getRecipes().map((r) => [r.id, r]));
    const checkedKeys = db.getCheckedKeys(req.params.weekStart);

    const summary = aggregateShoppingList(
      req.params.weekStart,
      plan?.days ?? [],
      recipesMap,
      settings.selectedStoreId,
      catalogMap,
      priceMap,
      checkedKeys
    );
    res.json(summary);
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

  // Store prices edit + live refresh
  app.put('/api/stores/:storeId/prices/:ingredientId', (req, res) => {
    const storeId = req.params.storeId as StoreId;
    const ingredientId = req.params.ingredientId;
    if (!IRISH_STORES.some((s) => s.id === storeId)) {
      res.status(400).json({ error: 'Unknown storeId.' });
      return;
    }
    const priceEur = Number(req.body?.priceEur);
    const packSize = Number(req.body?.packSize);
    if (!Number.isFinite(priceEur) || priceEur < 0 || !Number.isFinite(packSize) || packSize <= 0) {
      res.status(400).json({ error: 'Valid priceEur (>= 0) and packSize (> 0) are required.' });
      return;
    }
    const existing = db.getStorePrices(storeId).find((p) => p.ingredientId === ingredientId);
    const updated: StorePrice = {
      storeId,
      ingredientId,
      packSize,
      packUnit: req.body?.packUnit ?? existing?.packUnit ?? 'g',
      priceEur: Math.round(priceEur * 100) / 100,
      productName: typeof req.body?.productName === 'string' && req.body.productName.trim()
        ? req.body.productName.trim()
        : existing?.productName ?? ingredientId,
      brand: typeof req.body?.brand === 'string' && req.body.brand.trim()
        ? req.body.brand.trim()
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
    res.json({ storeId, query: q, products });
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
      imageUrl: detail.imageUrl,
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
      (updated) => db.upsertStorePrice(updated),
      100,
      (ing, nutrition) => db.upsertIngredient({ ...ing, nutritionPer100: nutrition })
    );
    res.json(result);
  });

  // Serve built frontend in production (so one process works over Tailscale too)
  const clientDist = path.resolve(process.cwd(), 'dist/client');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  return app;
}
