import type { Database, Statement } from 'better-sqlite3';
import type { ILogger } from '../logger/ILogger';

/**
 * Represents a row in the schema_migrations table.
 */
interface MigrationRow {
  version: string;
  applied_at: string;
}

/**
 * Interface for the SQLite adapter providing migration-aware database operations.
 */
export interface ISqliteAdapter {
  /**
   * Returns the underlying better-sqlite3 Database instance.
   */
  getDb(): Database;

  /**
   * Prepares and caches a SQL statement by key.
   * @param key - Unique identifier for the cached statement.
   * @param sql - SQL string to prepare.
   */
  prepare(key: string, sql: string): Statement;

  /**
   * Executes a function inside a SQLite transaction.
   * If the function throws, the transaction is rolled back.
   * @param fn - Function to execute within the transaction.
   */
  transaction<T>(fn: () => T): T;

  /**
   * Closes the database connection gracefully.
   */
  close(): void;
}

/**
 * SqliteAdapter wraps a better-sqlite3 Database instance and provides:
 * - Statement caching to avoid repeated prepare() overhead
 * - A typed transaction helper
 * - A clean close method for graceful shutdown
 *
 * This adapter is constructed with an already-opened and configured Database
 * (WAL mode, foreign keys, busy_timeout set by db/database.ts). It does NOT
 * own the database lifecycle — it receives it via constructor injection.
 */
export class SqliteAdapter implements ISqliteAdapter {
  private readonly statementCache: Map<string, Statement> = new Map();
  private readonly db: Database;
  private readonly logger: ILogger;

  /**
   * Creates a new SqliteAdapter.
   * @param db - An already-opened better-sqlite3 Database instance.
   * @param logger - Logger instance for operational messages.
   */
  constructor(db: Database, logger: ILogger) {
    this.db = db;
    this.logger = logger;
  }

  /**
   * Returns the raw better-sqlite3 Database instance.
   * Use sparingly — prefer the adapter's typed helpers.
   */
  public getDb(): Database {
    return this.db;
  }

  /**
   * Prepares a SQL statement and caches it by key.
   * Subsequent calls with the same key return the cached statement
   * without re-preparing, improving hot-path performance.
   *
   * @param key - Stable identifier for this statement (e.g. 'url.insert').
   * @param sql - Parameterized SQL string (? or @name placeholders).
   * @returns The prepared Statement instance.
   */
  public prepare(key: string, sql: string): Statement {
    const cached = this.statementCache.get(key);
    if (cached !== undefined) {
      return cached;
    }

    const stmt = this.db.prepare(sql);
    this.statementCache.set(key, stmt);
    this.logger.debug(`SqliteAdapter: prepared statement cached`, { key });
    return stmt;
  }

  /**
   * Executes the given function inside a SQLite BEGIN/COMMIT transaction.
   * If the function throws, the transaction is automatically rolled back
   * and the error is re-thrown.
   *
   * better-sqlite3 transactions are synchronous by design.
   *
   * @param fn - A synchronous function to run inside the transaction.
   * @returns The return value of fn.
   */
  public transaction<T>(fn: () => T): T {
    const txn = this.db.transaction(fn);
    return txn();
  }

  /**
   * Closes the database connection.
   * Clears the statement cache before closing to release references.
   * Should be called during graceful shutdown after all in-flight operations
   * have completed.
   */
  public close(): void {
    this.logger.info('SqliteAdapter: closing database connection');
    this.statementCache.clear();
    try {
      this.db.close();
      this.logger.info('SqliteAdapter: database connection closed');
    } catch (err) {
      this.logger.error('SqliteAdapter: error closing database connection', {
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }
}

/**
 * MigrationRunner handles version-controlled schema migrations for SQLite.
 *
 * On construction, it ensures the schema_migrations table exists. When
 * runMigrations() is called, it reads all migration definitions, compares
 * them against applied versions in schema_migrations, and applies any
 * unapplied migrations in ascending version order inside individual
 * transactions. This guarantees idempotent schema setup across restarts.
 */
export class MigrationRunner {
  private readonly adapter: ISqliteAdapter;
  private readonly logger: ILogger;

  /**
   * Creates a MigrationRunner.
   * @param adapter - The SqliteAdapter wrapping the target database.
   * @param logger - Logger for progress and error reporting.
   */
  constructor(adapter: ISqliteAdapter, logger: ILogger) {
    this.adapter = adapter;
    this.logger = logger;
  }

  /**
   * Ensures the schema_migrations tracking table exists.
   * This is always executed first so subsequent migration checks are safe.
   */
  private ensureMigrationsTable(): void {
    this.adapter.getDb().exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
    this.logger.debug('MigrationRunner: schema_migrations table ensured');
  }

  /**
   * Retrieves the set of already-applied migration versions from the database.
   * @returns A Set of version strings (e.g. '001', '002').
   */
  private getAppliedVersions(): Set<string> {
    const rows = this.adapter
      .getDb()
      .prepare('SELECT version FROM schema_migrations ORDER BY version ASC')
      .all() as MigrationRow[];

    return new Set(rows.map((r) => r.version));
  }

  /**
   * Records a migration version as applied in the schema_migrations table.
   * Must be called inside a transaction alongside the migration SQL itself.
   * @param version - The migration version string to record.
   */
  private recordMigration(version: string): void {
    this.adapter
      .getDb()
      .prepare(
        `INSERT INTO schema_migrations (version, applied_at)
         VALUES (?, datetime('now'))`
      )
      .run(version);
  }

  /**
   * Applies a single migration SQL block inside a transaction.
   * On success, records the version in schema_migrations.
   * On failure, rolls back and re-throws so the application fails fast.
   *
   * @param version - Version identifier for logging and recording.
   * @param sql - Full SQL block of the migration (may contain multiple statements).
   */
  private applyMigration(version: string, sql: string): void {
    this.logger.info(`MigrationRunner: applying migration ${version}`);
    try {
      this.adapter.transaction(() => {
        this.adapter.getDb().exec(sql);
        this.recordMigration(version);
      });
      this.logger.info(`MigrationRunner: migration ${version} applied successfully`);
    } catch (err) {
      this.logger.error(`MigrationRunner: failed to apply migration ${version}`, {
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }

  /**
   * Returns the ordered list of built-in migrations as {version, sql} pairs.
   * Migrations are defined inline to avoid filesystem dependencies at runtime.
   * Each migration is numbered with a zero-padded three-digit version string.
   */
  private getMigrationDefinitions(): Array<{ version: string; sql: string }> {
    return [
      {
        version: '001',
        sql: `
          CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL UNIQUE,
            name TEXT,
            password_hash TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

          CREATE TABLE IF NOT EXISTS api_keys (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            key_hash TEXT NOT NULL UNIQUE,
            masked_key TEXT NOT NULL,
            is_active INTEGER NOT NULL DEFAULT 1,
            last_used_at TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys(key_hash);
          CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(user_id);

          CREATE TABLE IF NOT EXISTS urls (
            id TEXT PRIMARY KEY,
            short_code TEXT NOT NULL UNIQUE,
            original_url TEXT NOT NULL,
            title TEXT,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            is_active INTEGER NOT NULL DEFAULT 1,
            expires_at TEXT,
            click_count INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          CREATE INDEX IF NOT EXISTS idx_urls_short_code ON urls(short_code);
          CREATE INDEX IF NOT EXISTS idx_urls_user_id ON urls(user_id);
          CREATE INDEX IF NOT EXISTS idx_urls_expires_at ON urls(expires_at) WHERE expires_at IS NOT NULL;
          CREATE INDEX IF NOT EXISTS idx_urls_is_active ON urls(is_active);

          CREATE TRIGGER IF NOT EXISTS trg_urls_updated_at
            AFTER UPDATE ON urls
            FOR EACH ROW
          BEGIN
            UPDATE urls SET updated_at = datetime('now') WHERE id = OLD.id;
          END;
        `,
      },
      {
        version: '002',
        sql: `
          CREATE TABLE IF NOT EXISTS click_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            url_id TEXT NOT NULL REFERENCES urls(id) ON DELETE CASCADE,
            short_code TEXT NOT NULL,
            clicked_at TEXT NOT NULL DEFAULT (datetime('now')),
            anonymized_ip TEXT,
            user_agent TEXT,
            referrer TEXT,
            device_type TEXT
          );
          CREATE INDEX IF NOT EXISTS idx_click_events_url_id ON click_events(url_id);
          CREATE INDEX IF NOT EXISTS idx_click_events_clicked_at ON click_events(clicked_at);
          CREATE INDEX IF NOT EXISTS idx_click_events_url_date ON click_events(url_id, clicked_at);

          CREATE TRIGGER IF NOT EXISTS trg_increment_click_count
            AFTER INSERT ON click_events
            FOR EACH ROW
          BEGIN
            UPDATE urls SET click_count = click_count + 1 WHERE id = NEW.url_id;
          END;
        `,
      },
    ];
  }

  /**
   * Runs all pending migrations in version order.
   *
   * Process:
   * 1. Ensure the schema_migrations table exists.
   * 2. Load applied version set from the DB.
   * 3. Iterate migration definitions sorted ascending by version.
   * 4. For each unapplied migration, apply it atomically.
   * 5. Log a summary of applied / skipped counts.
   *
   * This method is safe to call on every application startup.
   */
  public runMigrations(): void {
    this.logger.info('MigrationRunner: starting migration run');

    this.ensureMigrationsTable();

    const appliedVersions = this.getAppliedVersions();
    const definitions = this.getMigrationDefinitions().sort((a, b) =>
      a.version.localeCompare(b.version)
    );

    let applied = 0;
    let skipped = 0;

    for (const { version, sql } of definitions) {
      if (appliedVersions.has(version)) {
        this.logger.debug(`MigrationRunner: skipping already-applied migration ${version}`);
        skipped++;
        continue;
      }

      this.applyMigration(version, sql);
      applied++;
    }

    this.logger.info('MigrationRunner: migration run complete', {
      applied,
      skipped,
      total: definitions.length,
    });
  }
}