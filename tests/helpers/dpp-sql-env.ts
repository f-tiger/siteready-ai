import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  type D1DatabaseLike,
  type D1PreparedStatement,
  type D1Result,
  type DppCloudflareEnv,
  createInMemoryDppEnv,
} from "@/lib/dpp/runtime";

/**
 * Genuine SQLite-backed Cloudflare D1 test adapter (Node 22 `node:sqlite`)
 * Runs strictly inside `tests/` (never bundled into `.open-next/worker.js`)
 * and applies `migrations/0001_eu_dpp.sql` verbatim so all SQL constraints,
 * foreign keys, CHECK enums, and UNIQUE indexes are verified against real SQLite.
 */
export class SqliteD1Adapter implements D1DatabaseLike {
  readonly sqlite: DatabaseSync;

  constructor(migrationSql?: string) {
    this.sqlite = new DatabaseSync(":memory:");
    this.sqlite.exec("PRAGMA foreign_keys = ON;");
    if (migrationSql) {
      this.sqlite.exec(migrationSql);
    } else {
      const migrationsDir = path.resolve(__dirname, "../../apps/web/migrations");
      const files = fs
        .readdirSync(migrationsDir)
        .filter((f) => f.endsWith(".sql"))
        .sort();
      for (const file of files) {
        this.sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
      }
    }
  }

  prepare(query: string): D1PreparedStatement {
    const db = this.sqlite;
    let bound: unknown[] = [];

    const normalizeValue = (v: unknown): string | number | bigint | Uint8Array | null => {
      if (v === undefined || v === null) return null;
      if (typeof v === "boolean") return v ? 1 : 0;
      if (
        typeof v === "string" ||
        typeof v === "number" ||
        typeof v === "bigint" ||
        v instanceof Uint8Array
      ) {
        return v;
      }
      return JSON.stringify(v);
    };

    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        bound = values;
        return stmt;
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const prepared = db.prepare(query);
        const row = prepared.get(...bound.map(normalizeValue)) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (colName) return ((row[colName] as T) ?? null);
        return row as unknown as T;
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        const trimmed = query.trim().toUpperCase();
        const prepared = db.prepare(query);
        if (trimmed.startsWith("SELECT") || trimmed.includes("RETURNING")) {
          const rows = prepared.all(...bound.map(normalizeValue)) as unknown as T[];
          return { results: rows, success: true, meta: { changes: 0 } };
        }
        const res = prepared.run(...bound.map(normalizeValue));
        return {
          results: [],
          success: true,
          meta: {
            changes: Number(res.changes),
            last_row_id: Number(res.lastInsertRowid),
          },
        };
      },
      async run(): Promise<D1Result> {
        const prepared = db.prepare(query);
        const res = prepared.run(...bound.map(normalizeValue));
        return {
          results: [],
          success: true,
          meta: {
            changes: Number(res.changes),
            last_row_id: Number(res.lastInsertRowid),
          },
        };
      },
    };
    return stmt;
  }

  async batch<T = Record<string, unknown>>(
    statements: D1PreparedStatement[]
  ): Promise<D1Result<T>[]> {
    this.sqlite.exec("BEGIN;");
    try {
      const results: D1Result<T>[] = [];
      for (const s of statements) {
        results.push(await s.all<T>());
      }
      this.sqlite.exec("COMMIT;");
      return results;
    } catch (err) {
      this.sqlite.exec("ROLLBACK;");
      throw err;
    }
  }

  async exec(query: string): Promise<{ count: number; duration: number }> {
    const start = Date.now();
    this.sqlite.exec(query);
    return { count: 1, duration: Date.now() - start };
  }
}

export function installSqlBackedDppTestEnv(
  overrides: Partial<DppCloudflareEnv> = {}
): DppCloudflareEnv {
  const env = createInMemoryDppEnv({
    DB_EU: new SqliteD1Adapter(),
    ...overrides,
  });
  globalThis.__DPP_TEST_ENV__ = env;
  return env;
}

export function clearDppTestEnv(): void {
  globalThis.__DPP_TEST_ENV__ = undefined;
}
