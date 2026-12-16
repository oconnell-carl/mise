import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_SETTINGS,
  DEFAULT_USER_ID,
  MiseDb,
  RecipeOwnershipError,
  toPublicUser,
} from '../src/server/db.js';
import {
  buildSeedRecipes,
  buildSeedStorePrices,
  SEED_INGREDIENTS,
} from '../src/server/seedData.js';
import type {
  HouseholdSettings,
  IngredientCatalogItem,
  MealPlan,
  Recipe,
  StorePrice,
} from '../src/shared/types.js';

function makeSampleRecipe(id: string, title: string, isFavorite = false): Recipe {
  return {
    id,
    title,
    description: `${title} description`,
    servings: 4,
    prepMin: 10,
    cookMin: 20,
    cuisine: 'Irish',
    isFavorite,
    dietaryTags: ['high-protein'],
    appliances: ['hob'],
    ingredients: [
      {
        id: 'ing-1',
        ingredientId: 'chicken-breast',
        name: 'Chicken breast fillets',
        quantity: 500,
        unit: 'g',
        orderIndex: 0,
      },
    ],
    steps: [
      {
        id: 'step-1',
        stageIndex: 0,
        stageLabel: 'Cook',
        instruction: 'Cook the chicken thoroughly.',
        ingredientIds: ['ing-1'],
        durationMin: 15,
      },
    ],
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
  };
}

function makeSamplePlan(weekStart: string, recipeId: string, budgetCapEur: number): MealPlan {
  return {
    id: `plan-${weekStart}`,
    weekStart,
    storeId: 'tesco-ie',
    budgetCapEur,
    days: Array.from({ length: 7 }, (_, dayIndex) => ({
      dayIndex,
      recipeId,
      servings: 4,
      locked: dayIndex === 0,
    })),
    createdAt: '2026-12-10T09:00:00.000Z',
  };
}

function createV3Schema(raw: DatabaseSync): void {
  raw.exec(`
    CREATE TABLE ingredients (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      aisle TEXT NOT NULL,
      base_unit TEXT NOT NULL,
      grams_per_piece REAL NOT NULL,
      nutrition_json TEXT NOT NULL,
      allergens_json TEXT NOT NULL
    );
    CREATE TABLE store_prices (
      store_id TEXT NOT NULL,
      ingredient_id TEXT NOT NULL,
      pack_size REAL NOT NULL,
      pack_unit TEXT NOT NULL,
      price_eur REAL NOT NULL,
      product_name TEXT NOT NULL,
      brand TEXT,
      sku TEXT,
      image_url TEXT,
      price_per_unit TEXT,
      nutrition_json TEXT,
      product_url TEXT,
      source TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (store_id, ingredient_id)
    );
    CREATE TABLE recipes (
      id TEXT PRIMARY KEY,
      data_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      data_json TEXT NOT NULL
    );
    CREATE TABLE meal_plans (
      week_start TEXT PRIMARY KEY,
      data_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE shopping_checks (
      week_start TEXT NOT NULL,
      item_key TEXT NOT NULL,
      checked INTEGER NOT NULL,
      PRIMARY KEY (week_start, item_key)
    );
  `);
}

describe('MiseDb multi-user schema, tenant isolation, and v3-to-v4 migration', () => {
  const openDbs: MiseDb[] = [];
  const tempDirs: string[] = [];

  function createMemoryDb(): MiseDb {
    const db = new MiseDb(':memory:');
    openDbs.push(db);
    return db;
  }

  function createTempDir(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('initializes fresh databases at current schema version with DEFAULT_USER_ID and backward-compatible defaults', () => {
    const db = createMemoryDb();
    const ver = db.db.prepare('PRAGMA user_version').get() as { user_version: number };
    expect(ver.user_version).toBe(CURRENT_SCHEMA_VERSION);
    expect(CURRENT_SCHEMA_VERSION).toBe(5);

    const defaultUser = db.getUserById(DEFAULT_USER_ID);
    expect(defaultUser).not.toBeNull();
    expect(defaultUser?.id).toBe('local-default');
    expect(defaultUser?.role).toBe('member');

    expect(db.getSettings()).toEqual(DEFAULT_SETTINGS);
    expect(db.getSettings(DEFAULT_USER_ID)).toEqual(DEFAULT_SETTINGS);

    const defaultRecipes = db.getRecipes();
    expect(defaultRecipes.length).toBeGreaterThanOrEqual(60);
    expect(defaultRecipes.some((r) => r.isFavorite)).toBe(true);
    for (const r of defaultRecipes) {
      expect(db.getRecipeOwnerId(r.id)).toBeNull();
    }
  });

  it('manages users, normalized emails, sessions, expiry, and cascade deletion', () => {
    const db = createMemoryDb();

    const alice = db.createUser({
      email: '  Alice@Example.COM ',
      displayName: '  Alice  ',
      passwordHash: 'scrypt:hash-alice-1',
      role: 'admin',
      createdAt: '2026-12-10T10:00:00.000Z',
    });
    expect(alice.email).toBe('alice@example.com');
    expect(alice.displayName).toBe('Alice');
    expect(alice.role).toBe('admin');

    expect(db.getUserByEmail('ALICE@EXAMPLE.COM')).toEqual(alice);
    expect(db.getUserById(alice.id)).toEqual(alice);

    const publicAlice = toPublicUser(alice);
    expect('passwordHash' in publicAlice).toBe(false);
    expect(publicAlice.email).toBe('alice@example.com');

    expect(() =>
      db.createUser({
        email: 'alice@example.com',
        displayName: 'Duplicate Alice',
        passwordHash: 'scrypt:dup',
      })
    ).toThrow();

    expect(() =>
      db.createUser({
        email: '   ',
        displayName: 'No Email',
        passwordHash: 'scrypt:x',
      })
    ).toThrow();

    expect(() =>
      db.createUser({
        email: 'nodisplay@example.com',
        displayName: '   ',
        passwordHash: 'scrypt:x',
      })
    ).toThrow();

    const bob = db.createUser({
      email: 'bob@example.com',
      displayName: 'Bob',
      passwordHash: 'scrypt:hash-bob',
      createdAt: '2026-12-10T11:00:00.000Z',
    });
    expect(bob.role).toBe('member');

    const listed = db.listUsers();
    expect(listed.map((u) => u.email)).toContain('alice@example.com');
    expect(listed.map((u) => u.email)).toContain('bob@example.com');
    for (const u of listed) {
      expect('passwordHash' in u).toBe(false);
    }

    expect(
      db.updateUserPasswordHash(alice.id, 'scrypt:hash-alice-2', '2026-12-11T09:00:00.000Z')
    ).toBe(true);
    expect(db.getUserById(alice.id)?.passwordHash).toBe('scrypt:hash-alice-2');
    expect(db.getUserById(alice.id)?.updatedAt).toBe('2026-12-11T09:00:00.000Z');
    expect(db.updateUserPasswordHash('missing-user', 'scrypt:none')).toBe(false);

    const activeSession = db.createSession({
      tokenHash: 'hash-active',
      userId: alice.id,
      createdAt: '2026-12-10T12:00:00.000Z',
      expiresAt: '2026-12-20T12:00:00.000Z',
    });
    expect(activeSession.lastSeenAt).toBe('2026-12-10T12:00:00.000Z');

    db.createSession({
      tokenHash: 'hash-expired',
      userId: alice.id,
      createdAt: '2026-12-01T12:00:00.000Z',
      expiresAt: '2026-12-05T12:00:00.000Z',
    });
    db.createSession({
      tokenHash: 'hash-bob',
      userId: bob.id,
      createdAt: '2026-12-10T12:00:00.000Z',
      expiresAt: '2026-12-25T12:00:00.000Z',
    });

    const now = '2026-12-15T12:00:00.000Z';
    expect(db.getSessionByTokenHash('hash-active', now)).toEqual(activeSession);
    expect(db.getSessionByTokenHash('hash-expired', now)).toBeNull();

    expect(
      db.touchSession('hash-active', '2026-12-15T12:30:00.000Z', '2026-12-22T12:00:00.000Z')
    ).toBe(true);
    const touched = db.getSessionByTokenHash('hash-active', now);
    expect(touched?.lastSeenAt).toBe('2026-12-15T12:30:00.000Z');
    expect(touched?.expiresAt).toBe('2026-12-22T12:00:00.000Z');
    expect(db.touchSession('nonexistent-token')).toBe(false);

    expect(db.deleteExpiredSessions(now)).toBe(1);
    expect(db.deleteSession('hash-active')).toBe(true);
    expect(db.deleteSession('hash-active')).toBe(false);

    db.createSession({
      tokenHash: 'hash-alice-s2',
      userId: alice.id,
      expiresAt: '2026-12-30T00:00:00.000Z',
    });
    db.createSession({
      tokenHash: 'hash-alice-s3',
      userId: alice.id,
      expiresAt: '2026-12-30T00:00:00.000Z',
    });
    expect(db.deleteUserSessions(alice.id)).toBe(2);
    expect(db.getSessionByTokenHash('hash-bob', now)).not.toBeNull();

    db.createSession({
      tokenHash: 'hash-alice-cascade',
      userId: alice.id,
      expiresAt: '2026-12-30T00:00:00.000Z',
    });
    db.saveSettings({ ...DEFAULT_SETTINGS, weeklyBudgetEur: 145 }, alice.id);
    db.saveMealPlan(makeSamplePlan('2026-12-14', 'tuscan-chicken-pasta', 145), alice.id);
    db.setCheckedKey('2026-12-14', 'chicken-breast', true, alice.id);
    db.saveRecipe(makeSampleRecipe('alice-cascade-dish', 'Alice Cascade Dish', true), alice.id);
    db.toggleRecipeFavorite('tuscan-chicken-pasta', alice.id);
    db.upsertUserStorePrice(alice.id, {
      storeId: 'tesco-ie',
      ingredientId: 'chicken-breast',
      packSize: 500,
      packUnit: 'g',
      priceEur: 8.75,
      productName: 'Alice Custom Chicken',
      source: 'local',
      updatedAt: '2026-12-12T00:00:00.000Z',
    });

    db.saveSettings({ ...DEFAULT_SETTINGS, weeklyBudgetEur: 65 }, bob.id);
    db.saveMealPlan(makeSamplePlan('2026-12-14', 'tuscan-chicken-pasta', 65), bob.id);
    db.setCheckedKey('2026-12-14', 'chicken-breast', true, bob.id);
    db.saveRecipe(makeSampleRecipe('bob-private-dish', 'Bob Private Dish', true), bob.id);

    expect(db.deleteUser(alice.id)).toBe(true);
    expect(db.getUserById(alice.id)).toBeNull();
    expect(db.getSessionByTokenHash('hash-alice-cascade', now)).toBeNull();
    expect(db.getMealPlans(alice.id)).toEqual([]);
    expect(db.getCheckedKeys('2026-12-14', alice.id).size).toBe(0);
    expect(db.getRecipeOwnerId('alice-cascade-dish')).toBeUndefined();

    const remainingFavs = db.db
      .prepare('SELECT COUNT(*) as c FROM user_recipe_favorites WHERE user_id = ?')
      .get(alice.id) as { c: number };
    expect(remainingFavs.c).toBe(0);

    const remainingOverrides = db.db
      .prepare('SELECT COUNT(*) as c FROM user_store_prices WHERE user_id = ?')
      .get(alice.id) as { c: number };
    expect(remainingOverrides.c).toBe(0);

    expect(db.getRecipe('tuscan-chicken-pasta', bob.id)).not.toBeNull();
    expect(db.getSettings(bob.id).weeklyBudgetEur).toBe(65);
    expect(db.getMealPlan('2026-12-14', bob.id)?.budgetCapEur).toBe(65);
    expect(db.getCheckedKeys('2026-12-14', bob.id).has('chicken-breast')).toBe(true);
    expect(db.getRecipe('bob-private-dish', bob.id)?.title).toBe('Bob Private Dish');
    expect(db.getSessionByTokenHash('hash-bob', now)).not.toBeNull();
  });

  it('enforces strict tenant isolation between User A and User B across all user-scoped data', () => {
    const db = createMemoryDb();
    const userA = db.createUser({
      email: 'user-a@example.com',
      displayName: 'User A',
      passwordHash: 'hash-a',
    });
    const userB = db.createUser({
      email: 'user-b@example.com',
      displayName: 'User B',
      passwordHash: 'hash-b',
    });

    const settingsA: HouseholdSettings = {
      ...DEFAULT_SETTINGS,
      servings: 2,
      weeklyBudgetEur: 55,
      selectedStoreId: 'aldi-ie',
      blockedAllergens: ['dairy', 'nuts'],
      dietaryPreferences: ['vegetarian'],
      onboardingCompleted: true,
      kidFriendly: true,
    };
    const settingsB: HouseholdSettings = {
      ...DEFAULT_SETTINGS,
      servings: 6,
      weeklyBudgetEur: 140,
      selectedStoreId: 'dunnes',
      blockedAllergens: ['shellfish'],
      dietaryPreferences: ['high-protein'],
      onboardingCompleted: true,
      kidFriendly: false,
    };
    db.saveSettings(settingsA, userA.id);
    db.saveSettings(settingsB, userB.id);

    expect(db.getSettings(userA.id)).toEqual(settingsA);
    expect(db.getSettings(userB.id)).toEqual(settingsB);
    expect(db.getSettings(DEFAULT_USER_ID)).toEqual(DEFAULT_SETTINGS);

    const sharedWeek = '2026-12-14';
    const planA = makeSamplePlan(sharedWeek, 'tuscan-chicken-pasta', 55);
    const planB = makeSamplePlan(sharedWeek, 'babish-spaghetti-carbonara', 140);
    db.saveMealPlan(planA, userA.id);
    db.saveMealPlan(planB, userB.id);

    expect(db.getMealPlan(sharedWeek, userA.id)).toEqual(planA);
    expect(db.getMealPlan(sharedWeek, userB.id)).toEqual(planB);
    expect(db.getMealPlan(sharedWeek, DEFAULT_USER_ID)).toBeNull();
    expect(db.getMealPlans(userA.id)).toEqual([planA]);
    expect(db.getMealPlans(userB.id)).toEqual([planB]);

    db.setCheckedKey(sharedWeek, 'chicken-breast', true, userA.id);
    db.setCheckedKey(sharedWeek, 'garlic', true, userA.id);
    db.setCheckedKey(sharedWeek, 'chicken-breast', true, userB.id);
    db.setCheckedKey(sharedWeek, 'olive-oil', true, userB.id);

    db.pruneCheckedKeys(sharedWeek, new Set(['chicken-breast']), userA.id);
    expect(Array.from(db.getCheckedKeys(sharedWeek, userA.id))).toEqual(['chicken-breast']);
    expect(Array.from(db.getCheckedKeys(sharedWeek, userB.id)).sort()).toEqual([
      'chicken-breast',
      'olive-oil',
    ]);

    db.clearCheckedKeys(sharedWeek, userA.id);
    expect(db.getCheckedKeys(sharedWeek, userA.id).size).toBe(0);
    expect(Array.from(db.getCheckedKeys(sharedWeek, userB.id)).sort()).toEqual([
      'chicken-breast',
      'olive-oil',
    ]);

    expect(db.getRecipe('tuscan-chicken-pasta', userA.id)?.isFavorite).toBe(false);
    expect(db.getRecipe('tuscan-chicken-pasta', userB.id)?.isFavorite).toBe(false);

    const favA = db.toggleRecipeFavorite('tuscan-chicken-pasta', userA.id);
    expect(favA?.isFavorite).toBe(true);
    expect(db.getRecipe('tuscan-chicken-pasta', userA.id)?.isFavorite).toBe(true);
    expect(db.getRecipe('tuscan-chicken-pasta', userB.id)?.isFavorite).toBe(false);
    expect(
      db.getRecipes(userA.id).find((r) => r.id === 'tuscan-chicken-pasta')?.isFavorite
    ).toBe(true);
    expect(
      db.getRecipes(userB.id).find((r) => r.id === 'tuscan-chicken-pasta')?.isFavorite
    ).toBe(false);

    const unfavA = db.toggleRecipeFavorite('tuscan-chicken-pasta', userA.id);
    expect(unfavA?.isFavorite).toBe(false);
    expect(db.getRecipe('tuscan-chicken-pasta', userA.id)?.isFavorite).toBe(false);

    const sharedCommunityA = makeSampleRecipe('user-a-community-curry', 'User A Community Curry', true);
    const sharedCommunityB = makeSampleRecipe('user-b-community-ramen', 'User B Community Ramen', false);
    db.saveRecipe(sharedCommunityA, userA.id);
    db.saveRecipe(sharedCommunityB, userB.id);

    expect(db.getRecipe(sharedCommunityA.id, userA.id)).toEqual(sharedCommunityA);
    expect(db.getRecipe(sharedCommunityA.id, userB.id)).toEqual({
      ...sharedCommunityA,
      isFavorite: false,
    });
    expect(db.getRecipe(sharedCommunityA.id, DEFAULT_USER_ID)).toEqual({
      ...sharedCommunityA,
      isFavorite: false,
    });

    const recipesForA = db.getRecipes(userA.id);
    const recipesForB = db.getRecipes(userB.id);
    expect(recipesForA.find((r) => r.id === sharedCommunityA.id)?.isFavorite).toBe(true);
    expect(recipesForA.find((r) => r.id === sharedCommunityB.id)?.isFavorite).toBe(false);
    expect(recipesForB.find((r) => r.id === sharedCommunityA.id)?.isFavorite).toBe(false);
    expect(recipesForB.find((r) => r.id === sharedCommunityB.id)?.isFavorite).toBe(false);

    const favCommunityAByB = db.toggleRecipeFavorite(sharedCommunityA.id, userB.id);
    expect(favCommunityAByB).toEqual({ ...sharedCommunityA, isFavorite: true });
    expect(db.getRecipe(sharedCommunityA.id, userB.id)?.isFavorite).toBe(true);
    expect(db.getRecipe(sharedCommunityA.id, userA.id)?.isFavorite).toBe(true);
    expect(db.getRecipe(sharedCommunityA.id, DEFAULT_USER_ID)?.isFavorite).toBe(false);

    const unfavCommunityAByA = db.toggleRecipeFavorite(sharedCommunityA.id, userA.id);
    expect(unfavCommunityAByA).toEqual({ ...sharedCommunityA, isFavorite: false });
    expect(db.getRecipe(sharedCommunityA.id, userA.id)?.isFavorite).toBe(false);
    expect(db.getRecipe(sharedCommunityA.id, userB.id)?.isFavorite).toBe(true);
    expect(
      db.getRecipes(userB.id).find((r) => r.id === sharedCommunityA.id)?.isFavorite
    ).toBe(true);
    expect(
      db.getRecipes(userA.id).find((r) => r.id === sharedCommunityA.id)?.isFavorite
    ).toBe(false);

    expect(db.toggleRecipeFavorite('nonexistent-recipe-id', userB.id)).toBeNull();

    const baselineSharedChicken = db
      .getStorePrices('tesco-ie', userA.id)
      .find((p) => p.ingredientId === 'chicken-breast')!;
    const customIngredient: IngredientCatalogItem = {
      id: 'custom-saffron-threads',
      name: 'Saffron threads',
      aisle: 'Spices & Oils',
      baseUnit: 'g',
      gramsPerPiece: 1,
      nutritionPer100: { kcal: 310, proteinG: 11, carbsG: 65, fatG: 6, fiberG: 4 },
      allergens: [],
    };
    db.upsertIngredient(customIngredient);

    const overrideA: StorePrice = {
      storeId: 'tesco-ie',
      ingredientId: 'chicken-breast',
      packSize: 1000,
      packUnit: 'g',
      priceEur: 11.49,
      productName: 'User A Organic Chicken 1kg',
      brand: 'Local Farm',
      sku: 'LF-1000',
      source: 'local',
      updatedAt: '2026-12-15T10:00:00.000Z',
    };
    const customPriceA: StorePrice = {
      storeId: 'tesco-ie',
      ingredientId: customIngredient.id,
      packSize: 2,
      packUnit: 'g',
      priceEur: 4.5,
      productName: 'Spanish Saffron 2g',
      source: 'local',
      updatedAt: '2026-12-15T10:00:00.000Z',
    };
    db.upsertUserStorePrice(userA.id, overrideA);
    db.upsertUserStorePrice(userA.id, customPriceA);

    const tescoA = db.getStorePrices('tesco-ie', userA.id);
    const tescoB = db.getStorePrices('tesco-ie', userB.id);
    const allPricesA = db.getStorePrices(undefined, userA.id);
    const allPricesB = db.getStorePrices(undefined, userB.id);

    expect(tescoA.find((p) => p.ingredientId === 'chicken-breast')).toEqual(overrideA);
    expect(allPricesA.find((p) => p.storeId === 'tesco-ie' && p.ingredientId === 'chicken-breast')).toEqual(
      overrideA
    );
    expect(tescoA.find((p) => p.ingredientId === customIngredient.id)).toEqual(customPriceA);

    expect(tescoB.find((p) => p.ingredientId === 'chicken-breast')).toEqual(baselineSharedChicken);
    expect(tescoB.find((p) => p.ingredientId === customIngredient.id)).toBeUndefined();
    expect(
      allPricesB.find((p) => p.storeId === 'tesco-ie' && p.ingredientId === 'chicken-breast')
    ).toEqual(baselineSharedChicken);

    expect(db.deleteUserStorePrice(userA.id, 'tesco-ie', 'chicken-breast')).toBe(true);
    expect(db.deleteUserStorePrice(userA.id, 'tesco-ie', 'chicken-breast')).toBe(false);
    expect(
      db.getStorePrices('tesco-ie', userA.id).find((p) => p.ingredientId === 'chicken-breast')
    ).toEqual(baselineSharedChicken);
  });

  it('shares community recipes for read and favourites while enforcing creator and admin ownership on mutations', () => {
    const db = createMemoryDb();
    const userA = db.createUser({
      email: 'owner@example.com',
      displayName: 'Owner',
      passwordHash: 'hash-owner',
    });
    const userB = db.createUser({
      email: 'intruder@example.com',
      displayName: 'Intruder',
      passwordHash: 'hash-intruder',
    });
    const adminUser = db.createUser({
      email: 'admin@example.com',
      displayName: 'Admin',
      passwordHash: 'hash-admin',
      role: 'admin',
    });

    const ownedRecipe = makeSampleRecipe('owner-community-pie', 'Owner Pie', true);
    db.saveRecipe(ownedRecipe, userA.id);
    expect(db.getRecipeOwnerId(ownedRecipe.id)).toBe(userA.id);

    expect(db.getRecipe(ownedRecipe.id, userB.id)).toEqual({ ...ownedRecipe, isFavorite: false });
    expect(db.getRecipes(userB.id).some((r) => r.id === ownedRecipe.id)).toBe(true);
    expect(db.toggleRecipeFavorite(ownedRecipe.id, userB.id)?.isFavorite).toBe(true);
    expect(db.getRecipe(ownedRecipe.id, userA.id)?.isFavorite).toBe(true);
    expect(db.getRecipe(ownedRecipe.id, userB.id)?.isFavorite).toBe(true);

    expect(() =>
      db.saveRecipe({ ...ownedRecipe, title: 'Hijacked By B' }, userB.id)
    ).toThrow(RecipeOwnershipError);
    expect(() =>
      db.saveRecipe({ ...ownedRecipe, title: 'Hijacked By Default' }, DEFAULT_USER_ID)
    ).toThrow(RecipeOwnershipError);
    expect(db.getRecipe(ownedRecipe.id, userA.id)?.title).toBe('Owner Pie');

    const sharedRecipe = db.getRecipe('tuscan-chicken-pasta', userA.id)!;
    expect(db.getRecipeOwnerId(sharedRecipe.id)).toBeNull();
    expect(() =>
      db.saveRecipe({ ...sharedRecipe, title: 'Mutated Shared Recipe' }, userA.id)
    ).toThrow(RecipeOwnershipError);
    expect(db.getRecipe(sharedRecipe.id, userB.id)?.title).toBe(sharedRecipe.title);

    expect(db.deleteRecipe(ownedRecipe.id, userB.id)).toBe(false);
    expect(db.deleteRecipe(ownedRecipe.id, DEFAULT_USER_ID)).toBe(false);
    expect(db.deleteRecipe(sharedRecipe.id, userA.id)).toBe(false);
    expect(db.deleteRecipe('does-not-exist', adminUser.id)).toBe(false);
    expect(db.getRecipe(ownedRecipe.id, userA.id)).not.toBeNull();
    expect(db.getRecipe(sharedRecipe.id, userB.id)).not.toBeNull();

    const updatedOwned: Recipe = {
      ...ownedRecipe,
      title: 'Owner Updated Pie',
      isFavorite: false,
      updatedAt: '2026-12-12T10:00:00.000Z',
    };
    db.saveRecipe(updatedOwned, userA.id);
    expect(db.getRecipe(ownedRecipe.id, userA.id)).toEqual(updatedOwned);
    expect(db.getRecipe(ownedRecipe.id, userB.id)).toEqual({
      ...updatedOwned,
      isFavorite: true,
    });

    db.saveRecipe(
      {
        ...updatedOwned,
        title: 'Admin Curated Pie',
        isFavorite: true,
        updatedAt: '2026-12-12T11:00:00.000Z',
      },
      adminUser.id
    );
    expect(db.getRecipeOwnerId(ownedRecipe.id)).toBe(userA.id);
    expect(db.getRecipe(ownedRecipe.id, adminUser.id)?.title).toBe('Admin Curated Pie');
    expect(db.getRecipe(ownedRecipe.id, adminUser.id)?.isFavorite).toBe(true);
    expect(db.getRecipe(ownedRecipe.id, userA.id)?.isFavorite).toBe(false);
    expect(db.getRecipe(ownedRecipe.id, userB.id)?.isFavorite).toBe(true);

    db.toggleRecipeFavorite(ownedRecipe.id, userA.id);
    expect(db.deleteRecipe(ownedRecipe.id, userA.id)).toBe(true);
    expect(db.getRecipe(ownedRecipe.id, userA.id)).toBeNull();
    expect(db.getRecipe(ownedRecipe.id, userB.id)).toBeNull();
    const favRow = db.db
      .prepare('SELECT COUNT(*) as c FROM user_recipe_favorites WHERE recipe_id = ?')
      .get(ownedRecipe.id) as { c: number };
    expect(favRow.c).toBe(0);

    const adminModeratedRecipe = makeSampleRecipe('user-a-moderated-stew', 'User A Stew', false);
    db.saveRecipe(adminModeratedRecipe, userA.id);
    expect(db.deleteRecipe(adminModeratedRecipe.id, adminUser.id)).toBe(true);
    expect(db.getRecipe(adminModeratedRecipe.id, userA.id)).toBeNull();

    db.saveRecipe(
      {
        ...sharedRecipe,
        title: 'Admin Updated Tuscan Pasta',
        isFavorite: false,
        updatedAt: '2026-12-12T12:00:00.000Z',
      },
      adminUser.id
    );
    expect(db.getRecipeOwnerId(sharedRecipe.id)).toBeNull();
    expect(db.getRecipe(sharedRecipe.id, userA.id)?.title).toBe('Admin Updated Tuscan Pasta');

    const defaultShared = db.getRecipe(sharedRecipe.id, DEFAULT_USER_ID)!;
    db.saveRecipe({ ...defaultShared, isFavorite: !defaultShared.isFavorite }, DEFAULT_USER_ID);
    expect(db.getRecipe(sharedRecipe.id, DEFAULT_USER_ID)?.isFavorite).toBe(
      !defaultShared.isFavorite
    );
    expect(db.getRecipe(sharedRecipe.id, userA.id)?.isFavorite).toBe(false);
    expect(db.getRecipe(sharedRecipe.id, userB.id)?.isFavorite).toBe(false);

    expect(db.deleteRecipe(sharedRecipe.id, adminUser.id)).toBe(true);
    expect(db.getRecipe(sharedRecipe.id, DEFAULT_USER_ID)).toBeNull();
  });

  it('migrates a populated v3 SQLite database cleanly and idempotently to v4 with zero data loss', () => {
    const tmpDir = createTempDir('mise-v3-to-v4-');
    const dbPath = path.join(tmpDir, 'mise.db');
    const v3Timestamp = '2026-12-09T12:00:00.000Z';
    const seedRecipes = buildSeedRecipes(v3Timestamp);
    const seedPrices = buildSeedStorePrices(v3Timestamp);

    const legacySettings: HouseholdSettings = {
      servings: 2,
      weeklyBudgetEur: 115,
      selectedStoreId: 'supervalu',
      dietaryPreferences: ['vegetarian'],
      blockedAllergens: ['nuts'],
      availableAppliances: ['hob', 'oven', 'air-fryer'],
      onboardingCompleted: true,
      foodPriorities: ['high-protein', 'budget'],
      kidFriendly: true,
    };

    const editedSeedRecipe: Recipe = {
      ...seedRecipes.find((r) => r.id === 'tuscan-chicken-pasta')!,
      title: 'Family Extra-Basil Tuscan Chicken Pasta',
      isFavorite: true,
      updatedAt: '2026-12-09T18:00:00.000Z',
    };
    const unfavoritedSeedRecipe: Recipe = {
      ...seedRecipes.find((r) => r.id === 'babish-spaghetti-carbonara')!,
      isFavorite: false,
      updatedAt: '2026-12-09T18:05:00.000Z',
    };
    const customFavRecipe = makeSampleRecipe('custom-v3-fav-soup', 'Grandad Leek Soup', true);
    const customPlainRecipe = makeSampleRecipe('custom-v3-plain-toast', 'Cheese On Toast', false);

    const week1Plan = makeSamplePlan('2026-12-07', editedSeedRecipe.id, 115);
    const week2Plan = makeSamplePlan('2026-12-14', customFavRecipe.id, 115);

    const livePrice: StorePrice = {
      storeId: 'supervalu',
      ingredientId: 'chicken-breast',
      packSize: 500,
      packUnit: 'g',
      priceEur: 5.99,
      productName: 'SuperValu Irish Chicken Fillets 500g',
      brand: 'SuperValu',
      sku: 'SV-5511',
      source: 'live',
      updatedAt: '2026-12-09T11:00:00.000Z',
    };

    const raw = new DatabaseSync(dbPath);
    try {
      createV3Schema(raw);
      raw.exec('BEGIN');
      try {
        const insertIng = raw.prepare(
          'INSERT INTO ingredients (id, name, aisle, base_unit, grams_per_piece, nutrition_json, allergens_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        for (const ing of SEED_INGREDIENTS) {
          insertIng.run(
            ing.id,
            ing.name,
            ing.aisle,
            ing.baseUnit,
            ing.gramsPerPiece,
            JSON.stringify(ing.nutritionPer100),
            JSON.stringify(ing.allergens)
          );
        }

        const insertPrice = raw.prepare(
          `INSERT INTO store_prices (
             store_id, ingredient_id, pack_size, pack_unit, price_eur, product_name,
             brand, sku, image_url, price_per_unit, nutrition_json, product_url, source, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const p of seedPrices) {
          const item =
            p.storeId === livePrice.storeId && p.ingredientId === livePrice.ingredientId
              ? livePrice
              : p;
          insertPrice.run(
            item.storeId,
            item.ingredientId,
            item.packSize,
            item.packUnit,
            item.priceEur,
            item.productName,
            item.brand ?? null,
            item.sku ?? null,
            item.imageUrl ?? null,
            item.pricePerUnit ?? null,
            item.nutritionPer100 ? JSON.stringify(item.nutritionPer100) : null,
            item.productUrl ?? null,
            item.source,
            item.updatedAt
          );
        }

        const insertRecipe = raw.prepare(
          'INSERT INTO recipes (id, data_json, updated_at) VALUES (?, ?, ?)'
        );
        for (const r of seedRecipes) {
          const toStore =
            r.id === editedSeedRecipe.id
              ? editedSeedRecipe
              : r.id === unfavoritedSeedRecipe.id
                ? unfavoritedSeedRecipe
                : r;
          insertRecipe.run(toStore.id, JSON.stringify(toStore), toStore.updatedAt);
        }
        insertRecipe.run(customFavRecipe.id, JSON.stringify(customFavRecipe), customFavRecipe.updatedAt);
        insertRecipe.run(
          customPlainRecipe.id,
          JSON.stringify(customPlainRecipe),
          customPlainRecipe.updatedAt
        );

        raw
          .prepare('INSERT INTO settings (id, data_json) VALUES (1, ?)')
          .run(JSON.stringify(legacySettings));

        const insertPlan = raw.prepare(
          'INSERT INTO meal_plans (week_start, data_json, created_at) VALUES (?, ?, ?)'
        );
        insertPlan.run(week1Plan.weekStart, JSON.stringify(week1Plan), week1Plan.createdAt);
        insertPlan.run(week2Plan.weekStart, JSON.stringify(week2Plan), week2Plan.createdAt);

        const insertCheck = raw.prepare(
          'INSERT INTO shopping_checks (week_start, item_key, checked) VALUES (?, ?, ?)'
        );
        insertCheck.run('2026-12-07', 'chicken-breast', 1);
        insertCheck.run('2026-12-07', 'garlic', 0);
        insertCheck.run('2026-12-14', 'olive-oil', 1);

        raw.exec('PRAGMA user_version = 3');
        raw.exec('COMMIT');
      } catch (err) {
        raw.exec('ROLLBACK');
        throw err;
      }
    } finally {
      raw.close();
    }

    const migrated = new MiseDb(dbPath);
    openDbs.push(migrated);

    const ver = migrated.db.prepare('PRAGMA user_version').get() as { user_version: number };
    expect(ver.user_version).toBe(CURRENT_SCHEMA_VERSION);

    const legacySettingsTable = migrated.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'settings'")
      .get();
    expect(legacySettingsTable).toBeUndefined();

    expect(migrated.getUserById(DEFAULT_USER_ID)).not.toBeNull();
    expect(migrated.getSettings()).toEqual(legacySettings);
    expect(migrated.getMealPlans()).toEqual([week2Plan, week1Plan]);
    expect(migrated.getMealPlan('2026-12-07')).toEqual(week1Plan);
    expect(migrated.getMealPlan('2026-12-14')).toEqual(week2Plan);

    expect(Array.from(migrated.getCheckedKeys('2026-12-07'))).toEqual(['chicken-breast']);
    expect(Array.from(migrated.getCheckedKeys('2026-12-14'))).toEqual(['olive-oil']);

    expect(migrated.getRecipeOwnerId(editedSeedRecipe.id)).toBeNull();
    expect(migrated.getRecipeOwnerId(unfavoritedSeedRecipe.id)).toBeNull();
    expect(migrated.getRecipeOwnerId(customFavRecipe.id)).toBe(DEFAULT_USER_ID);
    expect(migrated.getRecipeOwnerId(customPlainRecipe.id)).toBe(DEFAULT_USER_ID);

    expect(migrated.getRecipe(editedSeedRecipe.id)).toEqual(editedSeedRecipe);
    expect(migrated.getRecipe(unfavoritedSeedRecipe.id)).toEqual(unfavoritedSeedRecipe);
    expect(migrated.getRecipe(customFavRecipe.id)).toEqual(customFavRecipe);
    expect(migrated.getRecipe(customPlainRecipe.id)).toEqual(customPlainRecipe);
    expect(migrated.getRecipes().length).toBe(seedRecipes.length + 2);

    const migratedLivePrice = migrated
      .getStorePrices('supervalu')
      .find((p) => p.ingredientId === 'chicken-breast');
    expect(migratedLivePrice).toEqual(livePrice);

    const newUser = migrated.createUser({
      email: 'friend@example.com',
      displayName: 'Friend',
      passwordHash: 'hash-friend',
    });
    expect(migrated.getSettings(newUser.id)).toEqual(DEFAULT_SETTINGS);
    expect(migrated.getMealPlans(newUser.id)).toEqual([]);
    expect(migrated.getCheckedKeys('2026-12-07', newUser.id).size).toBe(0);
    expect(migrated.getRecipe(editedSeedRecipe.id, newUser.id)?.isFavorite).toBe(false);
    expect(migrated.getRecipe(customFavRecipe.id, newUser.id)).toEqual({
      ...customFavRecipe,
      isFavorite: false,
    });
    expect(migrated.getRecipes(newUser.id).length).toBe(seedRecipes.length + 2);
    expect(migrated.toggleRecipeFavorite(customFavRecipe.id, newUser.id)?.isFavorite).toBe(true);
    expect(migrated.getRecipe(customFavRecipe.id, DEFAULT_USER_ID)?.isFavorite).toBe(true);
    expect(() =>
      migrated.saveRecipe({ ...customFavRecipe, title: 'Friend Overwrite' }, newUser.id)
    ).toThrow(RecipeOwnershipError);
    expect(migrated.deleteRecipe(customFavRecipe.id, newUser.id)).toBe(false);

    expect(migrated.deleteRecipe(customFavRecipe.id)).toBe(true);
    const orphanedFavs = migrated.db
      .prepare('SELECT COUNT(*) as c FROM user_recipe_favorites WHERE recipe_id = ?')
      .get(customFavRecipe.id) as { c: number };
    expect(orphanedFavs.c).toBe(0);

    const snapshotRecipes = migrated.getRecipes().sort((a, b) => a.id.localeCompare(b.id));
    migrated.close();
    openDbs.pop();

    const reopened = new MiseDb(dbPath);
    openDbs.push(reopened);
    const reopenedVer = reopened.db.prepare('PRAGMA user_version').get() as { user_version: number };
    expect(reopenedVer.user_version).toBe(CURRENT_SCHEMA_VERSION);
    expect(reopened.getSettings()).toEqual(legacySettings);
    expect(reopened.getMealPlans()).toEqual([week2Plan, week1Plan]);
    expect(Array.from(reopened.getCheckedKeys('2026-12-07'))).toEqual(['chicken-breast']);
    expect(reopened.getRecipes().sort((a, b) => a.id.localeCompare(b.id))).toEqual(snapshotRecipes);
    expect(reopened.getUserByEmail('friend@example.com')?.id).toBe(newUser.id);
  });
});
