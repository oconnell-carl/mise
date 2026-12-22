import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  ALL_APPLIANCES,
  FALLBACK_PLACEHOLDER_NUTRITION,
  type HouseholdSettings,
  type IngredientCatalogItem,
  type MealPlan,
  type PublicUser,
  type Recipe,
  type StoreId,
  type StorePrice,
  type UserRole,
  type UserSessionInfo,
} from '../shared/types.js';
import {
  buildSeedRecipeImageUrl,
  buildSeedRecipes,
  buildSeedStorePrices,
  buildV5SeedRecipes,
  SEED_INGREDIENTS,
  SEED_RECIPE_IMAGES,
} from './seedData.js';

export const DEFAULT_USER_ID = 'local-default';
export const DEFAULT_USER_EMAIL = 'local@mise.internal';
export const DEFAULT_USER_DISPLAY_NAME = 'Local Household';
export const CURRENT_SCHEMA_VERSION = 5;

export const DEFAULT_SETTINGS: HouseholdSettings = {
  servings: 4,
  weeklyBudgetEur: 80,
  selectedStoreId: 'tesco-ie',
  dietaryPreferences: [],
  blockedAllergens: [],
  availableAppliances: [...ALL_APPLIANCES],
  onboardingCompleted: false,
  foodPriorities: [],
  kidFriendly: false,
};

export interface StoredUser extends PublicUser {
  passwordHash: string;
}

export interface StoredSession extends UserSessionInfo {
  tokenHash: string;
}

export interface CreateUserInput {
  id?: string;
  email: string;
  displayName: string;
  passwordHash: string;
  role?: UserRole;
  createdAt?: string;
  updatedAt?: string;
}

export interface CreateSessionInput {
  tokenHash: string;
  userId: string;
  createdAt?: string;
  expiresAt: string;
  lastSeenAt?: string;
}

export function toPublicUser(user: StoredUser): PublicUser {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export class RecipeOwnershipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RecipeOwnershipError';
  }
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function isUserRole(value: string): value is UserRole {
  return value === 'admin' || value === 'member';
}

export class MiseDb {
  public readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.initSchema();
    this.seedIfEmpty();
  }

  private tableExists(tableName: string): boolean {
    const row = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(tableName) as { name: string } | undefined;
    return Boolean(row);
  }

  private hasColumn(tableName: string, columnName: string): boolean {
    const cols = this.db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
    return cols.some((c) => c.name === columnName);
  }

  private ensureDefaultUser(nowIso: string): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO users (id, email, display_name, password_hash, role, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        DEFAULT_USER_ID,
        DEFAULT_USER_EMAIL,
        DEFAULT_USER_DISPLAY_NAME,
        '!disabled',
        'member',
        nowIso,
        nowIso
      );
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ingredients (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        aisle TEXT NOT NULL,
        base_unit TEXT NOT NULL,
        grams_per_piece REAL NOT NULL,
        nutrition_json TEXT NOT NULL,
        allergens_json TEXT NOT NULL,
        nutrition_estimated INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS store_prices (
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
        PRIMARY KEY (store_id, ingredient_id),
        FOREIGN KEY (ingredient_id) REFERENCES ingredients(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'member',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

      CREATE TABLE IF NOT EXISTS user_settings (
        user_id TEXT PRIMARY KEY,
        data_json TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS recipes (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT,
        data_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS user_recipe_favorites (
        user_id TEXT NOT NULL,
        recipe_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, recipe_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS meal_plans (
        user_id TEXT NOT NULL,
        week_start TEXT NOT NULL,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, week_start),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS shopping_checks (
        user_id TEXT NOT NULL,
        week_start TEXT NOT NULL,
        item_key TEXT NOT NULL,
        checked INTEGER NOT NULL,
        PRIMARY KEY (user_id, week_start, item_key),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS user_store_prices (
        user_id TEXT NOT NULL,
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
        PRIMARY KEY (user_id, store_id, ingredient_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (ingredient_id) REFERENCES ingredients(id) ON DELETE CASCADE
      );
    `);

    const cols = new Set(
      (this.db.prepare('PRAGMA table_info(store_prices)').all() as Array<{ name: string }>).map((c) => c.name)
    );
    const additions: Array<[string, string]> = [
      ['brand', 'TEXT'],
      ['sku', 'TEXT'],
      ['image_url', 'TEXT'],
      ['price_per_unit', 'TEXT'],
      ['nutrition_json', 'TEXT'],
    ];
    for (const [col, sqlType] of additions) {
      if (!cols.has(col)) {
        this.db.exec(`ALTER TABLE store_prices ADD COLUMN ${col} ${sqlType}`);
      }
    }

    if (!this.hasColumn('ingredients', 'nutrition_estimated')) {
      this.db.exec('ALTER TABLE ingredients ADD COLUMN nutrition_estimated INTEGER NOT NULL DEFAULT 0');
      this.db
        .prepare(
          `UPDATE ingredients
           SET nutrition_estimated = 1
           WHERE id LIKE 'custom-%' AND nutrition_json = ?`
        )
        .run(JSON.stringify(FALLBACK_PLACEHOLDER_NUTRITION));
    }

    if (this.hasColumn('recipes', 'owner_user_id')) {
      this.db.exec('CREATE INDEX IF NOT EXISTS idx_recipes_owner_user_id ON recipes(owner_user_id);');
    }
  }

  private migrateToV1(): void {
    const updateStmt = this.db.prepare('UPDATE recipes SET data_json = ? WHERE id = ?');
    const existingRows = this.db.prepare('SELECT id, data_json FROM recipes').all() as Array<{
      id: string;
      data_json: string;
    }>;
    for (const row of existingRows) {
      if (!Object.hasOwn(SEED_RECIPE_IMAGES, row.id)) continue;
      const seedImg = SEED_RECIPE_IMAGES[row.id]!;
      try {
        const parsed = JSON.parse(row.data_json) as Recipe;
        if (!parsed.imageUrl) {
          parsed.imageUrl = seedImg;
          updateStmt.run(JSON.stringify(parsed), row.id);
        }
      } catch {
        continue;
      }
    }
    this.db.exec('PRAGMA user_version = 1');
  }

  private migrateToV2(): void {
    const nowIso = new Date().toISOString();
    this.db.exec('BEGIN');
    try {
      const insertIng = this.db.prepare(`
        INSERT OR IGNORE INTO ingredients (id, name, aisle, base_unit, grams_per_piece, nutrition_json, allergens_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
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

      const insertPrice = this.db.prepare(`
        INSERT OR IGNORE INTO store_prices (store_id, ingredient_id, pack_size, pack_unit, price_eur, product_name, product_url, source, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const p of buildSeedStorePrices(nowIso)) {
        insertPrice.run(
          p.storeId,
          p.ingredientId,
          p.packSize,
          p.packUnit,
          p.priceEur,
          p.productName,
          p.productUrl ?? null,
          p.source,
          p.updatedAt
        );
      }

      const selectRecipe = this.db.prepare('SELECT data_json FROM recipes WHERE id = ?');
      const insertRecipe = this.db.prepare(`
        INSERT OR IGNORE INTO recipes (id, data_json, updated_at) VALUES (?, ?, ?)
      `);
      const updateRecipeJson = this.db.prepare('UPDATE recipes SET data_json = ? WHERE id = ?');

      for (const seedRecipe of buildSeedRecipes(nowIso)) {
        const existing = selectRecipe.get(seedRecipe.id) as { data_json: string } | undefined;
        if (!existing) {
          insertRecipe.run(seedRecipe.id, JSON.stringify(seedRecipe), seedRecipe.updatedAt);
          continue;
        }
        try {
          const parsed = JSON.parse(existing.data_json) as Recipe;
          let changed = false;
          if (!parsed.cuisine && seedRecipe.cuisine) {
            parsed.cuisine = seedRecipe.cuisine;
            changed = true;
          }
          if (!parsed.inspiredBy && seedRecipe.inspiredBy) {
            parsed.inspiredBy = seedRecipe.inspiredBy;
            changed = true;
          }
          if (!parsed.imageUrl && seedRecipe.imageUrl) {
            parsed.imageUrl = seedRecipe.imageUrl;
            changed = true;
          }
          if (changed) {
            updateRecipeJson.run(JSON.stringify(parsed), seedRecipe.id);
          }
        } catch {
          continue;
        }
      }

      this.db.exec('PRAGMA user_version = 2');
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  private migrateToV3(): void {
    const nowIso = new Date().toISOString();
    this.db.exec('BEGIN');
    try {
      const insertRecipe = this.db.prepare(`
        INSERT OR IGNORE INTO recipes (id, data_json, updated_at) VALUES (?, ?, ?)
      `);
      for (const seedRecipe of buildSeedRecipes(nowIso)) {
        insertRecipe.run(seedRecipe.id, JSON.stringify(seedRecipe), seedRecipe.updatedAt);
      }
      this.db.exec('PRAGMA user_version = 3');
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  private migrateLegacySettings(): void {
    if (this.tableExists('settings')) {
      const legacyRow = this.db
        .prepare('SELECT data_json FROM settings WHERE id = 1')
        .get() as { data_json: string } | undefined;
      if (legacyRow) {
        this.db
          .prepare(
            `INSERT INTO user_settings (user_id, data_json) VALUES (?, ?)
             ON CONFLICT(user_id) DO NOTHING`
          )
          .run(DEFAULT_USER_ID, legacyRow.data_json);
      }
      this.db.exec('DROP TABLE settings');
    }
    this.db
      .prepare('INSERT OR IGNORE INTO user_settings (user_id, data_json) VALUES (?, ?)')
      .run(DEFAULT_USER_ID, JSON.stringify(DEFAULT_SETTINGS));
  }

  private migrateLegacyMealPlans(): void {
    if (this.hasColumn('meal_plans', 'user_id')) return;
    this.db.exec(`
      CREATE TABLE meal_plans_v4 (
        user_id TEXT NOT NULL,
        week_start TEXT NOT NULL,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, week_start),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
    `);
    this.db
      .prepare(
        `INSERT INTO meal_plans_v4 (user_id, week_start, data_json, created_at)
         SELECT ?, week_start, data_json, created_at FROM meal_plans`
      )
      .run(DEFAULT_USER_ID);
    this.db.exec('DROP TABLE meal_plans; ALTER TABLE meal_plans_v4 RENAME TO meal_plans;');
  }

  private migrateLegacyShoppingChecks(): void {
    if (this.hasColumn('shopping_checks', 'user_id')) return;
    this.db.exec(`
      CREATE TABLE shopping_checks_v4 (
        user_id TEXT NOT NULL,
        week_start TEXT NOT NULL,
        item_key TEXT NOT NULL,
        checked INTEGER NOT NULL,
        PRIMARY KEY (user_id, week_start, item_key),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
    `);
    this.db
      .prepare(
        `INSERT INTO shopping_checks_v4 (user_id, week_start, item_key, checked)
         SELECT ?, week_start, item_key, checked FROM shopping_checks`
      )
      .run(DEFAULT_USER_ID);
    this.db.exec('DROP TABLE shopping_checks; ALTER TABLE shopping_checks_v4 RENAME TO shopping_checks;');
  }

  private migrateLegacyRecipes(nowIso: string): void {
    if (this.hasColumn('recipes', 'owner_user_id')) return;
    const seedRecipeIds = new Set(buildSeedRecipes(nowIso).map((r) => r.id));
    const legacyRecipes = this.db
      .prepare('SELECT id, data_json, updated_at FROM recipes')
      .all() as Array<{ id: string; data_json: string; updated_at: string }>;

    this.db.exec(`
      CREATE TABLE recipes_v4 (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT,
        data_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE
      );
    `);

    const insertRecipeV4 = this.db.prepare(
      'INSERT INTO recipes_v4 (id, owner_user_id, data_json, updated_at) VALUES (?, ?, ?, ?)'
    );
    const favoriteRecipeIds: string[] = [];

    for (const row of legacyRecipes) {
      const ownerUserId = seedRecipeIds.has(row.id) ? null : DEFAULT_USER_ID;
      let normalizedJson = row.data_json;
      try {
        const parsed = JSON.parse(row.data_json) as Recipe;
        if (parsed.isFavorite) {
          favoriteRecipeIds.push(row.id);
        }
        normalizedJson = JSON.stringify({ ...parsed, isFavorite: false });
      } catch {
        insertRecipeV4.run(row.id, ownerUserId, normalizedJson, row.updated_at);
        continue;
      }
      insertRecipeV4.run(row.id, ownerUserId, normalizedJson, row.updated_at);
    }

    this.db.exec('DROP TABLE recipes; ALTER TABLE recipes_v4 RENAME TO recipes;');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_recipes_owner_user_id ON recipes(owner_user_id);');

    const insertFavorite = this.db.prepare(
      'INSERT OR IGNORE INTO user_recipe_favorites (user_id, recipe_id, created_at) VALUES (?, ?, ?)'
    );
    for (const recipeId of favoriteRecipeIds) {
      insertFavorite.run(DEFAULT_USER_ID, recipeId, nowIso);
    }
  }

  private migrateToV4(): void {
    const nowIso = new Date().toISOString();
    this.db.exec('PRAGMA foreign_keys = OFF;');
    try {
      this.db.exec('BEGIN');
      try {
        this.ensureDefaultUser(nowIso);
        this.migrateLegacySettings();
        this.migrateLegacyMealPlans();
        this.migrateLegacyShoppingChecks();
        this.migrateLegacyRecipes(nowIso);

        const fkIssues = this.db.prepare('PRAGMA foreign_key_check').all();
        if (fkIssues.length > 0) {
          throw new Error(`Foreign key check failed after v4 migration (${fkIssues.length} issues).`);
        }

        this.db.exec('PRAGMA user_version = 4');
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    } finally {
      this.db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  private migrateToV5(): void {
    const nowIso = new Date().toISOString();
    this.db.exec('BEGIN');
    try {
      const insertIng = this.db.prepare(`
        INSERT OR IGNORE INTO ingredients (id, name, aisle, base_unit, grams_per_piece, nutrition_json, allergens_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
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

      const insertPrice = this.db.prepare(`
        INSERT OR IGNORE INTO store_prices (store_id, ingredient_id, pack_size, pack_unit, price_eur, product_name, product_url, source, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const p of buildSeedStorePrices(nowIso)) {
        insertPrice.run(
          p.storeId,
          p.ingredientId,
          p.packSize,
          p.packUnit,
          p.priceEur,
          p.productName,
          p.productUrl ?? null,
          p.source,
          p.updatedAt
        );
      }

      const insertRecipe = this.db.prepare(`
        INSERT OR IGNORE INTO recipes (id, owner_user_id, data_json, updated_at)
        VALUES (?, NULL, ?, ?)
      `);
      for (const seedRecipe of buildV5SeedRecipes(nowIso)) {
        const storedRecipe: Recipe = { ...seedRecipe, isFavorite: false };
        insertRecipe.run(seedRecipe.id, JSON.stringify(storedRecipe), seedRecipe.updatedAt);
      }

      const updateRecipeJson = this.db.prepare('UPDATE recipes SET data_json = ? WHERE id = ?');
      const existingRows = this.db
        .prepare('SELECT id, data_json FROM recipes WHERE owner_user_id IS NULL')
        .all() as Array<{ id: string; data_json: string }>;
      for (const row of existingRows) {
        if (!Object.hasOwn(SEED_RECIPE_IMAGES, row.id)) continue;
        try {
          const parsed = JSON.parse(row.data_json) as Recipe;
          const legacyUnversioned = `/api/recipe-images/${row.id}.jpg`;
          const currentVersioned = buildSeedRecipeImageUrl(row.id);
          if (parsed.imageUrl === legacyUnversioned && currentVersioned !== legacyUnversioned) {
            parsed.imageUrl = currentVersioned;
            updateRecipeJson.run(JSON.stringify(parsed), row.id);
          }
        } catch {
          continue;
        }
      }

      this.db.exec(`PRAGMA user_version = ${CURRENT_SCHEMA_VERSION}`);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  private seedFreshDatabase(): void {
    const nowIso = new Date().toISOString();
    this.db.exec('BEGIN');
    try {
      this.ensureDefaultUser(nowIso);

      const insertIng = this.db.prepare(`
        INSERT INTO ingredients (id, name, aisle, base_unit, grams_per_piece, nutrition_json, allergens_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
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

      const insertPrice = this.db.prepare(`
        INSERT INTO store_prices (store_id, ingredient_id, pack_size, pack_unit, price_eur, product_name, product_url, source, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const p of buildSeedStorePrices(nowIso)) {
        insertPrice.run(
          p.storeId,
          p.ingredientId,
          p.packSize,
          p.packUnit,
          p.priceEur,
          p.productName,
          p.productUrl ?? null,
          p.source,
          p.updatedAt
        );
      }

      const insertRecipe = this.db.prepare(`
        INSERT INTO recipes (id, owner_user_id, data_json, updated_at) VALUES (?, NULL, ?, ?)
      `);
      const insertFavorite = this.db.prepare(`
        INSERT OR IGNORE INTO user_recipe_favorites (user_id, recipe_id, created_at) VALUES (?, ?, ?)
      `);
      for (const r of buildSeedRecipes(nowIso)) {
        const storedRecipe: Recipe = { ...r, isFavorite: false };
        insertRecipe.run(r.id, JSON.stringify(storedRecipe), r.updatedAt);
        if (r.isFavorite) {
          insertFavorite.run(DEFAULT_USER_ID, r.id, nowIso);
        }
      }

      this.db
        .prepare('INSERT OR IGNORE INTO user_settings (user_id, data_json) VALUES (?, ?)')
        .run(DEFAULT_USER_ID, JSON.stringify(DEFAULT_SETTINGS));
      this.db.exec(`PRAGMA user_version = ${CURRENT_SCHEMA_VERSION}`);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  private seedIfEmpty(): void {
    const countRow = this.db.prepare('SELECT COUNT(*) as c FROM ingredients').get() as { c: number };
    if (countRow.c > 0) {
      const verRow = this.db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
      let userVersion = verRow?.user_version ?? 0;

      if (userVersion < 1) {
        this.migrateToV1();
        userVersion = 1;
      }
      if (userVersion < 2) {
        this.migrateToV2();
        userVersion = 2;
      }
      if (userVersion < 3) {
        this.migrateToV3();
        userVersion = 3;
      }
      if (userVersion < 4) {
        this.migrateToV4();
        userVersion = 4;
      }
      if (userVersion < 5) {
        this.migrateToV5();
      }
      return;
    }

    const hasLegacyTables =
      this.tableExists('settings') ||
      !this.hasColumn('meal_plans', 'user_id') ||
      !this.hasColumn('shopping_checks', 'user_id') ||
      !this.hasColumn('recipes', 'owner_user_id');
    if (hasLegacyTables) {
      this.migrateToV4();
    }

    this.seedFreshDatabase();
  }

  private mapUserRow(row: Record<string, unknown>): StoredUser {
    const rawRole = String(row.role);
    const role: UserRole = isUserRole(rawRole) ? rawRole : 'member';
    return {
      id: String(row.id),
      email: String(row.email),
      displayName: String(row.display_name),
      passwordHash: String(row.password_hash),
      role,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapSessionRow(row: Record<string, unknown>): StoredSession {
    return {
      tokenHash: String(row.token_hash),
      userId: String(row.user_id),
      createdAt: String(row.created_at),
      expiresAt: String(row.expires_at),
      lastSeenAt: String(row.last_seen_at),
    };
  }

  private mapStorePriceRow(r: Record<string, unknown>): StorePrice {
    return {
      storeId: String(r.store_id) as StoreId,
      ingredientId: String(r.ingredient_id),
      packSize: Number(r.pack_size),
      packUnit: String(r.pack_unit) as StorePrice['packUnit'],
      priceEur: Number(r.price_eur),
      productName: String(r.product_name),
      brand: r.brand ? String(r.brand) : undefined,
      sku: r.sku ? String(r.sku) : undefined,
      imageUrl: r.image_url ? String(r.image_url) : undefined,
      pricePerUnit: r.price_per_unit ? String(r.price_per_unit) : undefined,
      nutritionPer100: r.nutrition_json ? JSON.parse(String(r.nutrition_json)) : undefined,
      productUrl: r.product_url ? String(r.product_url) : undefined,
      source: String(r.source) as StorePrice['source'],
      updatedAt: String(r.updated_at),
    };
  }

  private setRecipeFavoriteRow(
    userId: string,
    recipeId: string,
    isFavorite: boolean,
    nowIso: string
  ): void {
    if (isFavorite) {
      this.db
        .prepare(
          'INSERT OR IGNORE INTO user_recipe_favorites (user_id, recipe_id, created_at) VALUES (?, ?, ?)'
        )
        .run(userId, recipeId, nowIso);
    } else {
      this.db
        .prepare('DELETE FROM user_recipe_favorites WHERE user_id = ? AND recipe_id = ?')
        .run(userId, recipeId);
    }
  }

  createUser(input: CreateUserInput): StoredUser {
    const email = normalizeEmail(input.email);
    const displayName = input.displayName.trim();
    if (!email) {
      throw new Error('User email is required.');
    }
    if (!displayName) {
      throw new Error('User displayName is required.');
    }
    const id = input.id?.trim() || crypto.randomUUID();
    const role: UserRole = input.role && isUserRole(input.role) ? input.role : 'member';
    const createdAt = input.createdAt ?? new Date().toISOString();
    const updatedAt = input.updatedAt ?? createdAt;

    this.db
      .prepare(
        `INSERT INTO users (id, email, display_name, password_hash, role, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, email, displayName, input.passwordHash, role, createdAt, updatedAt);

    return {
      id,
      email,
      displayName,
      passwordHash: input.passwordHash,
      role,
      createdAt,
      updatedAt,
    };
  }

  getUserById(id: string): StoredUser | null {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapUserRow(row) : null;
  }

  getUserByEmail(email: string): StoredUser | null {
    const normalized = normalizeEmail(email);
    const row = this.db.prepare('SELECT * FROM users WHERE email = ?').get(normalized) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapUserRow(row) : null;
  }

  listUsers(): PublicUser[] {
    const rows = this.db
      .prepare('SELECT * FROM users ORDER BY created_at ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => toPublicUser(this.mapUserRow(row)));
  }

  updateUserPasswordHash(
    userId: string,
    passwordHash: string,
    updatedAt: string = new Date().toISOString()
  ): boolean {
    const res = this.db
      .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
      .run(passwordHash, updatedAt, userId);
    return Number(res.changes) > 0;
  }

  deleteUser(userId: string): boolean {
    const res = this.db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    return Number(res.changes) > 0;
  }

  createSession(input: CreateSessionInput): StoredSession {
    const createdAt = input.createdAt ?? new Date().toISOString();
    const lastSeenAt = input.lastSeenAt ?? createdAt;
    this.db
      .prepare(
        `INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(input.tokenHash, input.userId, createdAt, input.expiresAt, lastSeenAt);
    return {
      tokenHash: input.tokenHash,
      userId: input.userId,
      createdAt,
      expiresAt: input.expiresAt,
      lastSeenAt,
    };
  }

  getSessionByTokenHash(
    tokenHash: string,
    nowIso: string = new Date().toISOString()
  ): StoredSession | null {
    const row = this.db
      .prepare('SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ?')
      .get(tokenHash, nowIso) as Record<string, unknown> | undefined;
    return row ? this.mapSessionRow(row) : null;
  }

  touchSession(
    tokenHash: string,
    lastSeenAt: string = new Date().toISOString(),
    expiresAt?: string
  ): boolean {
    const res =
      expiresAt !== undefined
        ? this.db
            .prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?')
            .run(lastSeenAt, expiresAt, tokenHash)
        : this.db
            .prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?')
            .run(lastSeenAt, tokenHash);
    return Number(res.changes) > 0;
  }

  deleteSession(tokenHash: string): boolean {
    const res = this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return Number(res.changes) > 0;
  }

  deleteUserSessions(userId: string): number {
    const res = this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    return Number(res.changes);
  }

  deleteExpiredSessions(nowIso: string = new Date().toISOString()): number {
    const res = this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso);
    return Number(res.changes);
  }

  private mapIngredientRow(r: Record<string, unknown>): IngredientCatalogItem {
    const item: IngredientCatalogItem = {
      id: String(r.id),
      name: String(r.name),
      aisle: String(r.aisle) as IngredientCatalogItem['aisle'],
      baseUnit: String(r.base_unit) as IngredientCatalogItem['baseUnit'],
      gramsPerPiece: Number(r.grams_per_piece),
      nutritionPer100: JSON.parse(String(r.nutrition_json)),
      allergens: JSON.parse(String(r.allergens_json)),
    };
    if (Number(r.nutrition_estimated) === 1) {
      item.nutritionEstimated = true;
    }
    return item;
  }

  getIngredients(): IngredientCatalogItem[] {
    const rows = this.db.prepare('SELECT * FROM ingredients ORDER BY name ASC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapIngredientRow(r));
  }

  getIngredient(id: string): IngredientCatalogItem | null {
    const r = this.db.prepare('SELECT * FROM ingredients WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!r) return null;
    return this.mapIngredientRow(r);
  }

  createIngredientWithOptionalPrice(
    item: IngredientCatalogItem,
    initialPrice?: StorePrice,
    priceUserId?: string
  ): void {
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `INSERT INTO ingredients (id, name, aisle, base_unit, grams_per_piece, nutrition_json, allergens_json, nutrition_estimated)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          item.id,
          item.name,
          item.aisle,
          item.baseUnit,
          item.gramsPerPiece,
          JSON.stringify(item.nutritionPer100),
          JSON.stringify(item.allergens),
          item.nutritionEstimated ? 1 : 0
        );
      if (initialPrice) {
        if (priceUserId) {
          this.upsertUserStorePrice(priceUserId, initialPrice);
        } else {
          this.upsertStorePrice(initialPrice);
        }
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  upsertIngredient(item: IngredientCatalogItem): void {
    this.db
      .prepare(
        `INSERT INTO ingredients (id, name, aisle, base_unit, grams_per_piece, nutrition_json, allergens_json, nutrition_estimated)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, aisle=excluded.aisle, base_unit=excluded.base_unit,
           grams_per_piece=excluded.grams_per_piece, nutrition_json=excluded.nutrition_json,
           allergens_json=excluded.allergens_json, nutrition_estimated=excluded.nutrition_estimated`
      )
      .run(
        item.id,
        item.name,
        item.aisle,
        item.baseUnit,
        item.gramsPerPiece,
        JSON.stringify(item.nutritionPer100),
        JSON.stringify(item.allergens),
        item.nutritionEstimated ? 1 : 0
      );
  }

  getStorePrices(storeId?: StoreId, userId: string = DEFAULT_USER_ID): StorePrice[] {
    const sharedRows = (
      storeId
        ? this.db.prepare('SELECT * FROM store_prices WHERE store_id = ?').all(storeId)
        : this.db.prepare('SELECT * FROM store_prices').all()
    ) as Array<Record<string, unknown>>;

    const userRows = (
      storeId
        ? this.db
            .prepare('SELECT * FROM user_store_prices WHERE user_id = ? AND store_id = ?')
            .all(userId, storeId)
        : this.db.prepare('SELECT * FROM user_store_prices WHERE user_id = ?').all(userId)
    ) as Array<Record<string, unknown>>;

    const merged = new Map<string, StorePrice>();
    for (const row of sharedRows) {
      const mapped = this.mapStorePriceRow(row);
      merged.set(`${mapped.storeId}:${mapped.ingredientId}`, mapped);
    }
    for (const row of userRows) {
      const mapped = this.mapStorePriceRow(row);
      merged.set(`${mapped.storeId}:${mapped.ingredientId}`, mapped);
    }

    return Array.from(merged.values());
  }

  upsertStorePrice(price: StorePrice): void {
    this.db
      .prepare(
        `INSERT INTO store_prices (
           store_id, ingredient_id, pack_size, pack_unit, price_eur, product_name,
           brand, sku, image_url, price_per_unit, nutrition_json, product_url, source, updated_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(store_id, ingredient_id) DO UPDATE SET
           pack_size=excluded.pack_size, pack_unit=excluded.pack_unit, price_eur=excluded.price_eur,
           product_name=excluded.product_name, brand=excluded.brand, sku=excluded.sku,
           image_url=excluded.image_url, price_per_unit=excluded.price_per_unit,
           nutrition_json=excluded.nutrition_json, product_url=excluded.product_url,
           source=excluded.source, updated_at=excluded.updated_at`
      )
      .run(
        price.storeId,
        price.ingredientId,
        price.packSize,
        price.packUnit,
        price.priceEur,
        price.productName,
        price.brand ?? null,
        price.sku ?? null,
        price.imageUrl ?? null,
        price.pricePerUnit ?? null,
        price.nutritionPer100 ? JSON.stringify(price.nutritionPer100) : null,
        price.productUrl ?? null,
        price.source,
        price.updatedAt
      );
  }

  upsertUserStorePrice(userId: string, price: StorePrice): void {
    this.db
      .prepare(
        `INSERT INTO user_store_prices (
           user_id, store_id, ingredient_id, pack_size, pack_unit, price_eur, product_name,
           brand, sku, image_url, price_per_unit, nutrition_json, product_url, source, updated_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, store_id, ingredient_id) DO UPDATE SET
           pack_size=excluded.pack_size, pack_unit=excluded.pack_unit, price_eur=excluded.price_eur,
           product_name=excluded.product_name, brand=excluded.brand, sku=excluded.sku,
           image_url=excluded.image_url, price_per_unit=excluded.price_per_unit,
           nutrition_json=excluded.nutrition_json, product_url=excluded.product_url,
           source=excluded.source, updated_at=excluded.updated_at`
      )
      .run(
        userId,
        price.storeId,
        price.ingredientId,
        price.packSize,
        price.packUnit,
        price.priceEur,
        price.productName,
        price.brand ?? null,
        price.sku ?? null,
        price.imageUrl ?? null,
        price.pricePerUnit ?? null,
        price.nutritionPer100 ? JSON.stringify(price.nutritionPer100) : null,
        price.productUrl ?? null,
        price.source,
        price.updatedAt
      );
  }

  deleteUserStorePrice(userId: string, storeId: StoreId, ingredientId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM user_store_prices WHERE user_id = ? AND store_id = ? AND ingredient_id = ?')
      .run(userId, storeId, ingredientId);
    return Number(res.changes) > 0;
  }

  private isAdminUser(userId: string): boolean {
    const row = this.db.prepare('SELECT role FROM users WHERE id = ?').get(userId) as
      | { role: string }
      | undefined;
    return row?.role === 'admin';
  }

  private canMutateRecipe(ownerUserId: string | null, userId: string): boolean {
    if (ownerUserId === userId) return true;
    if (ownerUserId === null && userId === DEFAULT_USER_ID) return true;
    return this.isAdminUser(userId);
  }

  getRecipes(userId: string = DEFAULT_USER_ID): Recipe[] {
    const rows = this.db
      .prepare(
        `SELECT r.data_json, CASE WHEN f.recipe_id IS NOT NULL THEN 1 ELSE 0 END AS is_favorite
         FROM recipes r
         LEFT JOIN user_recipe_favorites f
           ON f.recipe_id = r.id AND f.user_id = ?
         ORDER BY r.updated_at DESC, r.id ASC`
      )
      .all(userId) as Array<{ data_json: string; is_favorite: number }>;
    return rows.map((r) => ({
      ...(JSON.parse(r.data_json) as Recipe),
      isFavorite: r.is_favorite === 1,
    }));
  }

  getRecipe(id: string, userId: string = DEFAULT_USER_ID): Recipe | null {
    const row = this.db
      .prepare(
        `SELECT r.data_json, CASE WHEN f.recipe_id IS NOT NULL THEN 1 ELSE 0 END AS is_favorite
         FROM recipes r
         LEFT JOIN user_recipe_favorites f
           ON f.recipe_id = r.id AND f.user_id = ?
         WHERE r.id = ?`
      )
      .get(userId, id) as { data_json: string; is_favorite: number } | undefined;
    if (!row) return null;
    return {
      ...(JSON.parse(row.data_json) as Recipe),
      isFavorite: row.is_favorite === 1,
    };
  }

  getRecipeOwnerId(id: string): string | null | undefined {
    const row = this.db.prepare('SELECT owner_user_id FROM recipes WHERE id = ?').get(id) as
      | { owner_user_id: string | null }
      | undefined;
    return row ? row.owner_user_id : undefined;
  }

  saveRecipe(recipe: Recipe, userId: string = DEFAULT_USER_ID): void {
    const nowIso = new Date().toISOString();
    const existing = this.db
      .prepare('SELECT owner_user_id FROM recipes WHERE id = ?')
      .get(recipe.id) as { owner_user_id: string | null } | undefined;

    if (existing && !this.canMutateRecipe(existing.owner_user_id, userId)) {
      throw new RecipeOwnershipError(
        existing.owner_user_id === null
          ? `Cannot overwrite shared catalog recipe "${recipe.id}".`
          : `Cannot overwrite recipe "${recipe.id}" owned by another user.`
      );
    }

    const storedPayload: Recipe = { ...recipe, isFavorite: false };

    this.db.exec('BEGIN');
    try {
      if (existing) {
        this.db
          .prepare('UPDATE recipes SET data_json = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(storedPayload), recipe.updatedAt, recipe.id);
      } else {
        this.db
          .prepare('INSERT INTO recipes (id, owner_user_id, data_json, updated_at) VALUES (?, ?, ?, ?)')
          .run(recipe.id, userId, JSON.stringify(storedPayload), recipe.updatedAt);
      }
      this.setRecipeFavoriteRow(userId, recipe.id, Boolean(recipe.isFavorite), nowIso);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  toggleRecipeFavorite(recipeId: string, userId: string = DEFAULT_USER_ID): Recipe | null {
    const row = this.db
      .prepare(
        `SELECT r.data_json, CASE WHEN f.recipe_id IS NOT NULL THEN 1 ELSE 0 END AS is_favorite
         FROM recipes r
         LEFT JOIN user_recipe_favorites f
           ON f.recipe_id = r.id AND f.user_id = ?
         WHERE r.id = ?`
      )
      .get(userId, recipeId) as { data_json: string; is_favorite: number } | undefined;
    if (!row) return null;

    const nextFavorite = row.is_favorite !== 1;
    this.setRecipeFavoriteRow(userId, recipeId, nextFavorite, new Date().toISOString());
    return {
      ...(JSON.parse(row.data_json) as Recipe),
      isFavorite: nextFavorite,
    };
  }

  deleteRecipe(id: string, userId: string = DEFAULT_USER_ID): boolean {
    const existing = this.db
      .prepare('SELECT owner_user_id FROM recipes WHERE id = ?')
      .get(id) as { owner_user_id: string | null } | undefined;
    if (!existing) return false;
    if (!this.canMutateRecipe(existing.owner_user_id, userId)) {
      return false;
    }
    const res = this.db.prepare('DELETE FROM recipes WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  getSettings(userId: string = DEFAULT_USER_ID): HouseholdSettings {
    const row = this.db
      .prepare('SELECT data_json FROM user_settings WHERE user_id = ?')
      .get(userId) as { data_json: string } | undefined;
    const base: HouseholdSettings = {
      ...DEFAULT_SETTINGS,
      dietaryPreferences: [...DEFAULT_SETTINGS.dietaryPreferences],
      blockedAllergens: [...DEFAULT_SETTINGS.blockedAllergens],
      availableAppliances: [...DEFAULT_SETTINGS.availableAppliances],
      foodPriorities: [...(DEFAULT_SETTINGS.foodPriorities ?? [])],
    };
    return row ? { ...base, ...JSON.parse(row.data_json) } : base;
  }

  saveSettings(settings: HouseholdSettings, userId: string = DEFAULT_USER_ID): void {
    this.db
      .prepare(
        `INSERT INTO user_settings (user_id, data_json) VALUES (?, ?)
         ON CONFLICT(user_id) DO UPDATE SET data_json=excluded.data_json`
      )
      .run(userId, JSON.stringify(settings));
  }

  getMealPlans(userId: string = DEFAULT_USER_ID): MealPlan[] {
    const rows = this.db
      .prepare('SELECT data_json FROM meal_plans WHERE user_id = ? ORDER BY week_start DESC')
      .all(userId) as Array<{ data_json: string }>;
    return rows.map((r) => JSON.parse(r.data_json) as MealPlan);
  }

  getMealPlan(weekStart: string, userId: string = DEFAULT_USER_ID): MealPlan | null {
    const row = this.db
      .prepare('SELECT data_json FROM meal_plans WHERE user_id = ? AND week_start = ?')
      .get(userId, weekStart) as { data_json: string } | undefined;
    return row ? (JSON.parse(row.data_json) as MealPlan) : null;
  }

  saveMealPlan(plan: MealPlan, userId: string = DEFAULT_USER_ID): void {
    this.db
      .prepare(
        `INSERT INTO meal_plans (user_id, week_start, data_json, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, week_start) DO UPDATE SET data_json=excluded.data_json`
      )
      .run(userId, plan.weekStart, JSON.stringify(plan), plan.createdAt);
  }

  getCheckedKeys(weekStart: string, userId: string = DEFAULT_USER_ID): Set<string> {
    const rows = this.db
      .prepare('SELECT item_key FROM shopping_checks WHERE user_id = ? AND week_start = ? AND checked = 1')
      .all(userId, weekStart) as Array<{ item_key: string }>;
    return new Set(rows.map((r) => r.item_key));
  }

  setCheckedKey(
    weekStart: string,
    itemKey: string,
    checked: boolean,
    userId: string = DEFAULT_USER_ID
  ): void {
    this.db
      .prepare(
        `INSERT INTO shopping_checks (user_id, week_start, item_key, checked) VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, week_start, item_key) DO UPDATE SET checked=excluded.checked`
      )
      .run(userId, weekStart, itemKey, checked ? 1 : 0);
  }

  clearCheckedKeys(weekStart: string, userId: string = DEFAULT_USER_ID): void {
    this.db
      .prepare('DELETE FROM shopping_checks WHERE user_id = ? AND week_start = ?')
      .run(userId, weekStart);
  }

  pruneCheckedKeys(
    weekStart: string,
    validKeys: Set<string>,
    userId: string = DEFAULT_USER_ID
  ): void {
    const existingRows = this.db
      .prepare('SELECT item_key FROM shopping_checks WHERE user_id = ? AND week_start = ?')
      .all(userId, weekStart) as Array<{ item_key: string }>;
    const del = this.db.prepare(
      'DELETE FROM shopping_checks WHERE user_id = ? AND week_start = ? AND item_key = ?'
    );
    for (const row of existingRows) {
      if (!validKeys.has(row.item_key)) {
        del.run(userId, weekStart, row.item_key);
      }
    }
  }

  ping(): boolean {
    try {
      const row = this.db.prepare('SELECT 1 AS ok').get() as { ok?: number } | undefined;
      return row?.ok === 1;
    } catch {
      return false;
    }
  }

  checkpointAndClose(): void {
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } finally {
      this.db.close();
    }
  }

  close(): void {
    this.db.close();
  }
}
