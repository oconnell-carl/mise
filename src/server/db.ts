import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  ALL_APPLIANCES,
  type HouseholdSettings,
  type IngredientCatalogItem,
  type MealPlan,
  type Recipe,
  type StoreId,
  type StorePrice,
} from '../shared/types.js';
import { buildSeedRecipes, buildSeedStorePrices, SEED_INGREDIENTS, SEED_RECIPE_IMAGES } from './seedData.js';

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

  private initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ingredients (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        aisle TEXT NOT NULL,
        base_unit TEXT NOT NULL,
        grams_per_piece REAL NOT NULL,
        nutrition_json TEXT NOT NULL,
        allergens_json TEXT NOT NULL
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

      CREATE TABLE IF NOT EXISTS recipes (
        id TEXT PRIMARY KEY,
        data_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        data_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS meal_plans (
        week_start TEXT PRIMARY KEY,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS shopping_checks (
        week_start TEXT NOT NULL,
        item_key TEXT NOT NULL,
        checked INTEGER NOT NULL,
        PRIMARY KEY (week_start, item_key)
      );
    `);

    // Idempotent column migration for existing databases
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
  }

  private seedIfEmpty() {
    const countRow = this.db.prepare('SELECT COUNT(*) as c FROM ingredients').get() as { c: number };
    if (countRow.c > 0) {
      const verRow = this.db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
      let userVersion = verRow?.user_version ?? 0;

      // One-time migration (PRAGMA user_version < 1): backfill bundled local imageUrl on
      // previously seeded recipes without overwriting user edits or future intentional clears.
      if (userVersion < 1) {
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
            // Skip malformed row rather than aborting startup
          }
        }
        this.db.exec('PRAGMA user_version = 1');
        userVersion = 1;
      }

      // One-time migration (PRAGMA user_version < 2): insert missing expanded seed ingredients,
      // missing store prices (never overwriting live-synced or user-edited prices), and missing
      // seeded recipes (never overwriting user edits or custom/imported recipes), plus backfill
      // cuisine/inspiredBy metadata on existing seeded recipes.
      if (userVersion < 2) {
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
              // Skip malformed row rather than aborting startup
            }
          }

          this.db.exec('PRAGMA user_version = 2');
          this.db.exec('COMMIT');
          userVersion = 2;
        } catch (err) {
          this.db.exec('ROLLBACK');
          throw err;
        }
      }

      // One-time migration (PRAGMA user_version < 3): insert newly added seeded recipes (44 -> 60)
      // without touching existing recipes, user edits, or live store prices.
      if (userVersion < 3) {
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
      return;
    }

    const nowIso = new Date().toISOString();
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
      INSERT INTO recipes (id, data_json, updated_at) VALUES (?, ?, ?)
    `);
    for (const r of buildSeedRecipes(nowIso)) {
      insertRecipe.run(r.id, JSON.stringify(r), r.updatedAt);
    }

    this.db
      .prepare('INSERT OR IGNORE INTO settings (id, data_json) VALUES (1, ?)')
      .run(JSON.stringify(DEFAULT_SETTINGS));
    this.db.exec('PRAGMA user_version = 3');
  }

  getIngredients(): IngredientCatalogItem[] {
    const rows = this.db.prepare('SELECT * FROM ingredients ORDER BY name ASC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      aisle: String(r.aisle) as IngredientCatalogItem['aisle'],
      baseUnit: String(r.base_unit) as IngredientCatalogItem['baseUnit'],
      gramsPerPiece: Number(r.grams_per_piece),
      nutritionPer100: JSON.parse(String(r.nutrition_json)),
      allergens: JSON.parse(String(r.allergens_json)),
    }));
  }

  getIngredient(id: string): IngredientCatalogItem | null {
    const r = this.db.prepare('SELECT * FROM ingredients WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      name: String(r.name),
      aisle: String(r.aisle) as IngredientCatalogItem['aisle'],
      baseUnit: String(r.base_unit) as IngredientCatalogItem['baseUnit'],
      gramsPerPiece: Number(r.grams_per_piece),
      nutritionPer100: JSON.parse(String(r.nutrition_json)),
      allergens: JSON.parse(String(r.allergens_json)),
    };
  }

  createIngredientWithOptionalPrice(item: IngredientCatalogItem, initialPrice?: StorePrice): void {
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `INSERT INTO ingredients (id, name, aisle, base_unit, grams_per_piece, nutrition_json, allergens_json)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          item.id,
          item.name,
          item.aisle,
          item.baseUnit,
          item.gramsPerPiece,
          JSON.stringify(item.nutritionPer100),
          JSON.stringify(item.allergens)
        );
      if (initialPrice) {
        this.upsertStorePrice(initialPrice);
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
        `INSERT INTO ingredients (id, name, aisle, base_unit, grams_per_piece, nutrition_json, allergens_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, aisle=excluded.aisle, base_unit=excluded.base_unit,
           grams_per_piece=excluded.grams_per_piece, nutrition_json=excluded.nutrition_json,
           allergens_json=excluded.allergens_json`
      )
      .run(
        item.id,
        item.name,
        item.aisle,
        item.baseUnit,
        item.gramsPerPiece,
        JSON.stringify(item.nutritionPer100),
        JSON.stringify(item.allergens)
      );
  }

  getStorePrices(storeId?: StoreId): StorePrice[] {
    const rows = (
      storeId
        ? this.db.prepare('SELECT * FROM store_prices WHERE store_id = ?').all(storeId)
        : this.db.prepare('SELECT * FROM store_prices').all()
    ) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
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
    }));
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

  getRecipes(): Recipe[] {
    const rows = this.db.prepare('SELECT data_json FROM recipes ORDER BY updated_at DESC').all() as Array<{ data_json: string }>;
    return rows.map((r) => JSON.parse(r.data_json) as Recipe);
  }

  getRecipe(id: string): Recipe | null {
    const row = this.db.prepare('SELECT data_json FROM recipes WHERE id = ?').get(id) as { data_json: string } | undefined;
    return row ? (JSON.parse(row.data_json) as Recipe) : null;
  }

  saveRecipe(recipe: Recipe): void {
    this.db
      .prepare(
        `INSERT INTO recipes (id, data_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET data_json=excluded.data_json, updated_at=excluded.updated_at`
      )
      .run(recipe.id, JSON.stringify(recipe), recipe.updatedAt);
  }

  deleteRecipe(id: string): boolean {
    const res = this.db.prepare('DELETE FROM recipes WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  getSettings(): HouseholdSettings {
    const row = this.db.prepare('SELECT data_json FROM settings WHERE id = 1').get() as { data_json: string } | undefined;
    return row ? { ...DEFAULT_SETTINGS, ...JSON.parse(row.data_json) } : { ...DEFAULT_SETTINGS };
  }

  saveSettings(settings: HouseholdSettings): void {
    this.db
      .prepare('INSERT INTO settings (id, data_json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data_json=excluded.data_json')
      .run(JSON.stringify(settings));
  }

  getMealPlans(): MealPlan[] {
    const rows = this.db.prepare('SELECT data_json FROM meal_plans ORDER BY week_start DESC').all() as Array<{ data_json: string }>;
    return rows.map((r) => JSON.parse(r.data_json) as MealPlan);
  }

  getMealPlan(weekStart: string): MealPlan | null {
    const row = this.db.prepare('SELECT data_json FROM meal_plans WHERE week_start = ?').get(weekStart) as { data_json: string } | undefined;
    return row ? (JSON.parse(row.data_json) as MealPlan) : null;
  }

  saveMealPlan(plan: MealPlan): void {
    this.db
      .prepare(
        `INSERT INTO meal_plans (week_start, data_json, created_at) VALUES (?, ?, ?)
         ON CONFLICT(week_start) DO UPDATE SET data_json=excluded.data_json`
      )
      .run(plan.weekStart, JSON.stringify(plan), plan.createdAt);
  }

  getCheckedKeys(weekStart: string): Set<string> {
    const rows = this.db
      .prepare('SELECT item_key FROM shopping_checks WHERE week_start = ? AND checked = 1')
      .all(weekStart) as Array<{ item_key: string }>;
    return new Set(rows.map((r) => r.item_key));
  }

  setCheckedKey(weekStart: string, itemKey: string, checked: boolean): void {
    this.db
      .prepare(
        `INSERT INTO shopping_checks (week_start, item_key, checked) VALUES (?, ?, ?)
         ON CONFLICT(week_start, item_key) DO UPDATE SET checked=excluded.checked`
      )
      .run(weekStart, itemKey, checked ? 1 : 0);
  }

  clearCheckedKeys(weekStart: string): void {
    this.db.prepare('DELETE FROM shopping_checks WHERE week_start = ?').run(weekStart);
  }

  pruneCheckedKeys(weekStart: string, validKeys: Set<string>): void {
    const existing = this.getCheckedKeys(weekStart);
    const del = this.db.prepare('DELETE FROM shopping_checks WHERE week_start = ? AND item_key = ?');
    for (const key of existing) {
      if (!validKeys.has(key)) {
        del.run(weekStart, key);
      }
    }
  }

  close(): void {
    this.db.close();
  }
}
