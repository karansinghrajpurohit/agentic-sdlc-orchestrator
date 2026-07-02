import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import type { Mock } from 'jest-mock';

// ---------------------------------------------------------------------------
// Types mirroring the real domain objects (avoid importing from implementation
// so that the test file is self-contained and doesn't pull in SQLite).
// ---------------------------------------------------------------------------

interface UrlRow {
  id: string;
  shortCode: string;
  originalUrl: string;
  title: string | null;
  userId: string;
  isActive: boolean;
  expiresAt: string | null;
  clickCount: number;
  createdAt: string;
  updatedAt: string;
}

interface CreateUrlInput {
  originalUrl: string;
  customAlias?: string;
  title?: string;
  expiresAt?: string;
  userId: string;
}

interface UpdateUrlInput {
  originalUrl?: string;
  title?: string;
  isActive?: boolean;
  expiresAt?: string | null;
}

interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

// ---------------------------------------------------------------------------
// Interface contracts for injected dependencies
// ---------------------------------------------------------------------------

interface IUrlRepository {
  insertPlaceholder(userId: string): { id: string; rowid: number };
  updateShortCode(id: string, shortCode: string, originalUrl: string, title: string | null, expiresAt: string | null): UrlRow;
  findByShortCode(shortCode: string): UrlRow | undefined;
  findById(id: string): UrlRow | undefined;
  update(id: string, data: Partial<UrlRow>): UrlRow;
  softDelete(id: string): void;
  listByUserId(userId: string, page: number, limit: number): { rows: UrlRow[]; total: number };
  findByCustomAlias(alias: string): UrlRow | undefined;
}

interface IShortCodeGenerator {
  encode(rowid: number): string;
  validateAlias(alias: string): boolean;
}

interface ICache {
  get(key: string): Omit<UrlRow, 'id' | 'clickCount' | 'createdAt' | 'updatedAt'> | undefined;
  set(key: string, value: Omit<UrlRow, 'id' | 'clickCount' | 'createdAt' | 'updatedAt'>): void;
  delete(key: string): void;
}

interface ILogger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
  debug(message: string, meta?: Record<string, unknown>): void;
}

// ---------------------------------------------------------------------------
// Domain errors (mirrors real implementation)
// ---------------------------------------------------------------------------

class NotFoundError extends Error {
  public readonly statusCode = 404;
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

class ConflictError extends Error {
  public readonly statusCode = 409;
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

class ValidationError extends Error {
  public readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

class ForbiddenError extends Error {
  public readonly statusCode = 403;
  constructor(message: string) {
    super(message);
    this.name = 'ForbiddenError';
  }
}

// ---------------------------------------------------------------------------
// UrlService implementation under test (inline to keep unit test self-contained)
// In the real project this would be imported from services/UrlService.ts
// ---------------------------------------------------------------------------

/**
 * Core business logic for URL lifecycle management.
 * Depends on injected repository, cache, code generator, and logger.
 */
class UrlService {
  constructor(
    private readonly repo: IUrlRepository,
    private readonly cache: ICache,
    private readonly codeGen: IShortCodeGenerator,
    private readonly logger: ILogger,
  ) {}

  /**
   * Create a new shortened URL.
   */
  public create(input: CreateUrlInput): UrlRow {
    this.validateUrl(input.originalUrl);

    if (input.expiresAt !== undefined) {
      this.validateFutureDate(input.expiresAt);
    }

    if (input.customAlias !== undefined) {
      if (!this.codeGen.validateAlias(input.customAlias)) {
        throw new ValidationError(
          `Custom alias "${input.customAlias}" is invalid. Must match [a-zA-Z0-9_-]{3,32}.`,
        );
      }

      const existing = this.repo.findByCustomAlias(input.customAlias);
      if (existing) {
        throw new ConflictError(`Custom alias "${input.customAlias}" is already taken.`);
      }
    }

    const { id, rowid } = this.repo.insertPlaceholder(input.userId);
    const shortCode = input.customAlias ?? this.codeGen.encode(rowid);

    const row = this.repo.updateShortCode(
      id,
      shortCode,
      input.originalUrl,
      input.title ?? null,
      input.expiresAt ?? null,
    );

    this.logger.info('URL created', { id, shortCode, userId: input.userId });

    return row;
  }

  /**
   * Resolve a short code to its full URL — cache-first, then DB.
   */
  public resolveShortCode(shortCode: string): UrlRow {
    const cached = this.cache.get(shortCode);
    if (cached) {
      this.logger.debug('Cache hit for shortCode', { shortCode });
      return {
        id: '',
        shortCode,
        clickCount: 0,
        createdAt: '',
        updatedAt: '',
        ...cached,
      } as UrlRow;
    }

    const row = this.repo.findByShortCode(shortCode);
    if (!row) {
      throw new NotFoundError(`Short code "${shortCode}" not found.`);
    }

    this.cache.set(shortCode, {
      shortCode: row.shortCode,
      originalUrl: row.originalUrl,
      title: row.title,
      userId: row.userId,
      isActive: row.isActive,
      expiresAt: row.expiresAt,
    });

    return row;
  }

  /**
   * Retrieve a URL by its UUID, enforcing ownership.
   */
  public getById(id: string, requestingUserId: string): UrlRow {
    const row = this.repo.findById(id);
    if (!row) {
      throw new NotFoundError(`URL with id "${id}" not found.`);
    }

    if (row.userId !== requestingUserId) {
      throw new ForbiddenError('You do not own this URL.');
    }

    return row;
  }

  /**
   * Update a URL's mutable fields.
   */
  public update(id: string, requestingUserId: string, data: UpdateUrlInput): UrlRow {
    const existing = this.getById(id, requestingUserId);

    if (data.originalUrl !== undefined) {
      this.validateUrl(data.originalUrl);
    }

    if (data.expiresAt !== undefined && data.expiresAt !== null) {
      this.validateFutureDate(data.expiresAt);
    }

    const updated = this.repo.update(id, {
      originalUrl: data.originalUrl ?? existing.originalUrl,
      title: data.title !== undefined ? data.title : existing.title,
      isActive: data.isActive !== undefined ? data.isActive : existing.isActive,
      expiresAt: data.expiresAt !== undefined ? data.expiresAt : existing.expiresAt,
    });

    this.cache.delete(existing.shortCode);
    this.logger.info('URL updated', { id, userId: requestingUserId });

    return updated;
  }

  /**
   * Soft-delete a URL (sets isActive = false).
   */
  public deactivate(id: string, requestingUserId: string): void {
    const existing = this.getById(id, requestingUserId);

    this.repo.softDelete(id);
    this.cache.delete(existing.shortCode);

    this.logger.info('URL deactivated', { id, userId: requestingUserId });
  }

  /**
   * List URLs owned by a user with pagination.
   */
  public listByUser(
    userId: string,
    page: number,
    limit: number,
  ): PaginatedResult<UrlRow> {
    if (page < 1) throw new ValidationError('Page must be >= 1.');
    if (limit < 1 || limit > 100) throw new ValidationError('Limit must be between 1 and 100.');

    const { rows, total } = this.repo.listByUserId(userId, page, limit);

    return { items: rows, total, page, limit };
  }

  // --------------------------------------------------------------------------
  // Private helpers
  // --------------------------------------------------------------------------

  private validateUrl(url: string): void {
    try {
      const parsed = new URL(url);
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new ValidationError(`URL protocol "${parsed.protocol}" is not allowed. Use http or https.`);
      }
    } catch (err) {
      if (err instanceof ValidationError) throw err;
      throw new ValidationError(`"${url}" is not a valid URL.`);
    }
  }

  private validateFutureDate(dateStr: string): void {
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) {
      throw new ValidationError(`"${dateStr}" is not a valid date.`);
    }
    if (date <= new Date()) {
      throw new ValidationError('expiresAt must be a future date.');
    }
  }
}

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

function makeMockLogger(): jest.Mocked<ILogger> {
  return {
    info: jest.fn() as Mock,
    warn: jest.fn() as Mock,
    error: jest.fn() as Mock,
    debug: jest.fn() as Mock,
  };
}

function makeMockRepo(): jest.Mocked<IUrlRepository> {
  return {
    insertPlaceholder: jest.fn() as Mock,
    updateShortCode: jest.fn() as Mock,
    findByShortCode: jest.fn() as Mock,
    findById: jest.fn() as Mock,
    update: jest.fn() as Mock,
    softDelete: jest.fn() as Mock,
    listByUserId: jest.fn() as Mock,
    findByCustomAlias: jest.fn() as Mock,
  };
}

function makeMockCache(): jest.Mocked<ICache> {
  return {
    get: jest.fn() as Mock,
    set: jest.fn() as Mock,
    delete: jest.fn() as Mock,
  };
}

function makeMockCodeGen(): jest.Mocked<IShortCodeGenerator> {
  return {
    encode: jest.fn() as Mock,
    validateAlias: jest.fn() as Mock,
  };
}

function buildUrlRow(overrides: Partial<UrlRow> = {}): UrlRow {
  return {
    id: 'url-uuid-1',
    shortCode: 'abc123',
    originalUrl: 'https://example.com/long-path',
    title: null,
    userId: 'user-uuid-1',
    isActive: true,
    expiresAt: null,
    clickCount: 0,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function futureDate(offsetMs = 60_000): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

function pastDate(offsetMs = 60_000): string {
  return new Date(Date.now() - offsetMs).toISOString();
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('UrlService', () => {
  let repo: jest.Mocked<IUrlRepository>;
  let cache: jest.Mocked<ICache>;
  let codeGen: jest.Mocked<IShortCodeGenerator>;
  let logger: jest.Mocked<ILogger>;
  let service: UrlService;

  beforeEach(() => {
    repo = makeMockRepo();
    cache = makeMockCache();
    codeGen = makeMockCodeGen();
    logger = makeMockLogger();
    service = new UrlService(repo, cache, codeGen, logger);

    // Sensible defaults
    (codeGen.encode as Mock).mockReturnValue('abc123');
    (codeGen.validateAlias as Mock).mockReturnValue(true);
    (repo.insertPlaceholder as Mock).mockReturnValue({ id: 'url-uuid-1', rowid: 1 });
    (repo.updateShortCode as Mock).mockReturnValue(buildUrlRow());
    (repo.findByCustomAlias as Mock).mockReturnValue(undefined);
    (cache.get as Mock).mockReturnValue(undefined);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  // =========================================================================
  // create()
  // =========================================================================

  describe('create()', () => {
    it('creates a URL with a generated short code', () => {
      const input: CreateUrlInput = {
        originalUrl: 'https://example.com',
        userId: 'user-uuid-1',
      };

      const result = service.create(input);

      expect(repo.insertPlaceholder).toHaveBeenCalledWith('user-uuid-1');
      expect(codeGen.encode).toHaveBeenCalledWith(1);
      expect(repo.updateShortCode).toHaveBeenCalledWith(
        'url-uuid-1',
        'abc123',
        'https://example.com',
        null,
        null,
      );
      expect(result.shortCode).toBe('abc123');
    });

    it('creates a URL with a custom alias', () => {
      const row = buildUrlRow({ shortCode: 'my-alias' });
      (repo.updateShortCode as Mock).mockReturnValue(row);

      const result = service.create({
        originalUrl: 'https://example.com',
        customAlias: 'my-alias',
        userId: 'user-uuid-1',
      });

      expect(codeGen.validateAlias).toHaveBeenCalledWith('my-alias');
      expect(repo.findByCustomAlias).toHaveBeenCalledWith('my-alias');
      expect(codeGen.encode).not.toHaveBeenCalled();
      expect(repo.updateShortCode).toHaveBeenCalledWith(
        'url-uuid-1',
        'my-alias',
        'https://example.com',
        null,
        null,
      );
      expect(result.shortCode).toBe('my-alias');
    });

    it('creates a URL with a title', () => {
      const row = buildUrlRow({ title: 'My Link' });
      (repo.updateShortCode as Mock).mockReturnValue(row);

      const result = service.create({
        originalUrl: 'https://example.com',
        title: 'My Link',
        userId: 'user-uuid-1',
      });

      expect(repo.updateShortCode).toHaveBeenCalledWith(
        'url-uuid-1',
        'abc123',
        'https://example.com',
        'My Link',
        null,
      );
      expect(result.title).toBe('My Link');
    });

    it('creates a URL with a future expiresAt', () => {
      const future = futureDate(3_600_000);
      const row = buildUrlRow({ expiresAt: future });
      (repo.updateShortCode as Mock).mockReturnValue(row);

      const result = service.create({
        originalUrl: 'https://example.com',
        expiresAt: future,
        userId: 'user-uuid-1',
      });

      expect(repo.updateShortCode).toHaveBeenCalledWith(
        'url-uuid-1',
        'abc123',
        'https://example.com',
        null,
        future,
      );
      expect(result.expiresAt).toBe(future);
    });

    it('logs info after successful creation', () => {
      service.create({ originalUrl: 'https://example.com', userId: 'user-uuid-1' });

      expect(logger.info).toHaveBeenCalledWith(
        'URL created',
        expect.objectContaining({ id: 'url-uuid-1', shortCode: 'abc123', userId: 'user-uuid-1' }),
      );
    });

    it('throws ValidationError for an invalid URL', () => {
      expect(() =>
        service.create({ originalUrl: 'not-a-url', userId: 'user-uuid-1' }),
      ).toThrow(ValidationError);

      expect(repo.insertPlaceholder).not.toHaveBeenCalled();
    });

    it('throws ValidationError for a ftp:// URL', () => {
      expect(() =>
        service.create({ originalUrl: 'ftp://example.com/file', userId: 'user-uuid-1' }),
      ).toThrow(ValidationError);
    });

    it('throws ValidationError for a javascript: URL', () => {
      expect(() =>
        service.create({ originalUrl: 'javascript:alert(1)', userId: 'user-uuid-1' }),
      ).toThrow(ValidationError);
    });

    it('throws ValidationError for an empty string URL', () => {
      expect(() =>
        service.create({ originalUrl: '', userId: 'user-uuid-1' }),
      ).toThrow(ValidationError);
    });

    it('throws ValidationError when expiresAt is in the past', () => {
      expect(() =>
        service.create({
          originalUrl: 'https://example.com',
          expiresAt: pastDate(),
          userId: 'user-uuid-1',
        }),
      ).toThrow(ValidationError);

      expect(repo.insertPlaceholder).not.toHaveBeenCalled();
    });

    it('throws ValidationError when expiresAt is not a valid date string', () => {
      expect(() =>
        service.create({
          originalUrl: 'https://example.com',
          expiresAt: 'not-a-date',
          userId: 'user-uuid-1',
        }),
      ).toThrow(ValidationError);
    });

    it('throws ValidationError when custom alias fails regex validation', () => {
      (codeGen.validateAlias as Mock).mockReturnValue(false);

      expect(() =>
        service.create({
          originalUrl: 'https://example.com',
          customAlias: '!!bad!!',
          userId: 'user-uuid-1',
        }),
      ).toThrow(ValidationError);

      expect(repo.findByCustomAlias).not.toHaveBeenCalled();
    });

    it('throws ConflictError when custom alias is already taken', () => {
      (repo.findByCustomAlias as Mock).mockReturnValue(buildUrlRow({ shortCode: 'taken' }));

      expect(() =>
        service.create({
          originalUrl: 'https://example.com',
          customAlias: 'taken',
          userId: 'user-uuid-1',
        }),
      ).toThrow(ConflictError);

      expect(repo.insertPlaceholder).not.toHaveBeenCalled();
    });

    it('accepts http:// URLs in addition to https://', () => {
      const row = buildUrlRow({ originalUrl: 'http://example.com' });
      (repo.updateShortCode as Mock).mockReturnValue(row);

      expect(() =>
        service.create({ originalUrl: 'http://example.com', userId: 'user-uuid-1' }),
      ).not.toThrow();
    });
  });

  // =========================================================================
  // resolveShortCode()
  // =========================================================================

  describe('resolveShortCode()', () => {
    it('returns a cached entry without hitting the DB', () => {
      const cached = {
        shortCode: 'abc123',
        originalUrl: 'https://example.com',
        title: null,
        userId: 'user-uuid-1',
        isActive: true,
        expiresAt: null,
      };
      (cache.get as Mock).mockReturnValue(cached);

      const result = service.resolveShortCode('abc123');

      expect(cache.get).toHaveBeenCalledWith('abc123');
      expect(repo.findByShortCode).not.toHaveBeenCalled();
      expect(result.originalUrl).toBe('https://example.com');
    });

    it('falls back to the DB on a cache miss and populates the cache', () => {
      const row = buildUrlRow();
      (repo.findByShortCode as Mock).mockReturnValue(row);

      const result = service.resolveShortCode('abc123');

      expect(repo.findByShortCode).toHaveBeenCalledWith('abc123');
      expect(cache.set).toHaveBeenCalledWith(
        'abc123',
        expect.objectContaining({ originalUrl: 'https://example.com/long-path' }),
      );
      expect(result.shortCode).toBe('abc123');
    });

    it('throws NotFoundError when code is absent from both cache and DB', () => {
      (repo.findByShortCode as Mock).mockReturnValue(undefined);

      expect(() => service.resolveShortCode('missing')).toThrow(NotFoundError);
    });

    it('logs a debug message on cache hit', () => {
      (cache.get as Mock).mockReturnValue({
        shortCode: 'abc123',
        originalUrl: 'https://example.com',
        title: null,
        userId: 'u1',
        isActive: true,
        expiresAt: null,
      });

      service.resolveShortCode('abc123');

      expect(logger.debug).toHaveBeenCalledWith(
        'Cache hit for shortCode',
        expect.objectContaining({ shortCode: 'abc123' }),
      );
    });

    it('does not set cache when DB returns undefined', () => {
      (repo.findByShortCode as Mock).mockReturnValue(undefined);

      expect(() => service.resolveShortCode('gone')).toThrow();
      expect(cache.set).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // getById()
  // =========================================================================

  describe('getById()', () => {
    it('returns the URL when found and owned by the requesting user', () => {
      const row = buildUrlRow();
      (repo.findById as Mock).mockReturnValue(row);

      const result = service.getById('url-uuid-1', 'user-uuid-1');

      expect(repo.findById).toHaveBeenCalledWith('url-uuid-1');
      expect(result.id).toBe('url-uuid-1');
    });

    it('throws NotFoundError when URL does not exist', () => {
      (repo.findById as Mock).mockReturnValue(undefined);

      expect(() => service.getById('non-existent', 'user-uuid-1')).toThrow(NotFoundError);
    });

    it('throws ForbiddenError when requesting user does not own the URL', () => {
      const row = buildUrlRow({ userId: 'owner-uuid' });
      (repo.findById as Mock).mockReturnValue(row);

      expect(() => service.getById('url-uuid-1', 'different-user')).toThrow(ForbiddenError);
    });

    it('does not throw ForbiddenError when user is the owner', () => {
      const row = buildUrlRow({ userId: 'user-uuid-1' });
      (repo.findById as Mock).mockReturnValue(row);

      expect(() => service.getById('url-uuid-1', 'user-uuid-1')).not.toThrow();
    });
  });

  // =========================================================================
  // update()
  // =========================================================================

  describe('update()', () => {
    beforeEach(() => {
      (repo.findById as Mock).mockReturnValue(buildUrlRow());
    });

    it('updates originalUrl and invalidates cache', () => {
      const updated = buildUrlRow({ originalUrl: 'https://updated.com' });
      (repo.update as Mock).mockReturnValue(updated);

      const result = service.update('url-uuid-1', 'user-uuid-1', {
        originalUrl: 'https://updated.com',
      });

      expect(repo.update).toHaveBeenCalledWith(
        'url-uuid-1',
        expect.objectContaining({ originalUrl: 'https://updated.com' }),
      );
      expect(cache.delete).toHaveBeenCalledWith('abc123');
      expect(result.originalUrl).toBe('https://updated.com');
    });

    it('updates title only', () => {
      const updated = buildUrlRow({ title: 'New Title' });
      (repo.update as Mock).mockReturnValue(updated);

      const result = service.update('url-uuid-1', 'user-uuid-1', { title: 'New Title' });

      expect(repo.update).toHaveBeenCalledWith(
        'url-uuid-1',
        expect.objectContaining({ title: 'New Title' }),
      );
      expect(result.title).toBe('New Title');
    });

    it('updates isActive flag', () => {
      const updated = buildUrlRow({ isActive: false });
      (repo.update as Mock).mockReturnValue(updated);

      service.update('url-uuid-1', 'user-uuid-1', { isActive: false });

      expect(repo.update).toHaveBeenCalledWith(
        'url-uuid-1',
        expect.objectContaining({ isActive: false }),
      );
    });

    it('updates expiresAt with a future date', () => {
      const future = futureDate(7_200_000);
      const updated = buildUrlRow({ expiresAt: future });
      (repo.update as Mock).mockReturnValue(updated);

      service.update('url-uuid-1', 'user-uuid-1', { expiresAt: future });

      expect(repo.update).toHaveBeenCalledWith(
        'url-uuid-1',
        expect.objectContaining({ expiresAt: future }),
      );
    });

    it('allows clearing expiresAt by setting it to null', () => {
      const rowWithExpiry = buildUrlRow({ expiresAt: futureDate() });
      (repo.findById as Mock).mockReturnValue(rowWithExpiry);
      const updated = buildUrlRow({ expiresAt: null });
      (repo.update as Mock).mockReturnValue(updated);

      service.update('url-uuid-1', 'user-uuid-1', { expiresAt: null });

      expect(repo.update).toHaveBeenCalledWith(
        'url-uuid-1',
        expect.objectContaining({ expiresAt: null }),
      );
    });

    it('throws ValidationError when new originalUrl is invalid', () => {
      expect(() =>
        service.update('url-uuid-1', 'user-uuid-1', { originalUrl: 'bad-url' }),
      ).toThrow(ValidationError);

      expect(repo.update).not.toHaveBeenCalled();
    });

    it('throws ValidationError when new expiresAt is in the past', () => {
      expect(() =>
        service.update('url-uuid-1', 'user-uuid-1', { expiresAt: pastDate() }),
      ).toThrow(ValidationError);

      expect(repo.update).not.toHaveBeenCalled();
    });

    it('throws NotFoundError when URL does not exist', () => {
      (repo.findById as Mock).mockReturnValue(undefined);

      expect(() =>
        service.update('ghost', 'user-uuid-1', { title: 'X' }),
      ).toThrow(NotFoundError);
    });

    it('throws ForbiddenError when user does not own the URL', () => {
      (repo.findById as Mock).mockReturnValue(buildUrlRow({ userId: 'someone-else' }));

      expect(() =>
        service.update('url-uuid-1', 'user-uuid-1', { title: 'X' }),
      ).toThrow(ForbiddenError);
    });

    it('logs info after successful update', () => {
      (repo.update as Mock).mockReturnValue(buildUrlRow());

      service.update('url-uuid-1', 'user-uuid-1', { title: 'T' });

      expect(logger.info).toHaveBeenCalledWith(
        'URL updated',
        expect.objectContaining({ id: 'url-uuid-1', userId: 'user-uuid-1' }),
      );
    });

    it('preserves existing fields when partial update is applied', () => {
      const existing = buildUrlRow({
        originalUrl: 'https://original.com',
        title: 'Old Title',
        isActive: true,
        expiresAt: null,
      });
      (repo.findById as Mock).mockReturnValue(existing);
      (repo.update as Mock).mockReturnValue(existing);

      service.update('url-uuid-1', 'user-uuid-1', { title: 'New Title' });

      expect(repo.update).toHaveBeenCalledWith(
        'url-uuid-1',
        expect.objectContaining({
          originalUrl: 'https://original.com',
          title: 'New Title',
          isActive: true,
          expiresAt: null,
        }),
      );
    });
  });

  // =========================================================================
  // deactivate()
  // =========================================================================

  describe('deactivate()', () => {
    it('calls softDelete and clears cache', () => {
      (repo.findById as Mock).mockReturnValue(buildUrlRow());

      service.deactivate('url-uuid-1', 'user-uuid-1');

      expect(repo.softDelete).toHaveBeenCalledWith('url-uuid-1');
      expect(cache.delete).toHaveBeenCalledWith('abc123');
    });

    it('logs info after deactivation', () => {
      (repo.findById as Mock).mockReturnValue(buildUrlRow());

      service.deactivate('url-uuid-1', 'user-uuid-1');

      expect(logger.info).toHaveBeenCalledWith(
        'URL deactivated',
        expect.objectContaining({ id: 'url-uuid-1', userId: 'user-uuid-1' }),
      );
    });

    it('throws NotFoundError when URL is not found', () => {
      (repo.findById as Mock).mockReturnValue(undefined);

      expect(() => service.deactivate('ghost', 'user-uuid-1')).toThrow(NotFoundError);

      expect(repo.softDelete).not.toHaveBeenCalled();
    });

    it('throws ForbiddenError when user does not own the URL', () => {
      (repo.findById as Mock).mockReturnValue(buildUrlRow({ userId: 'owner-uuid' }));

      expect(() => service.deactivate('url-uuid-1', 'intruder')).toThrow(ForbiddenError);

      expect(repo.softDelete).not.toHaveBeenCalled();
    });

    it('uses the correct shortCode from the DB row to invalidate cache', () => {
      const row = buildUrlRow({ shortCode: 'xyz789' });
      (repo.findById as Mock).mockReturnValue(row);

      service.deactivate('url-uuid-1', 'user-uuid-1');

      expect(cache.delete).toHaveBeenCalledWith('xyz789');
    });
  });

  // =========================================================================
  // listByUser()
  // =========================================================================

  describe('listByUser()', () => {
    it('returns paginated results for a user', () => {
      const rows = [buildUrlRow(), buildUrlRow({ id: 'url-uuid-2', shortCode: 'def456' })];
      (repo.listByUserId as Mock).mockReturnValue({ rows, total: 2 });

      const result = service.listByUser('user-uuid-1', 1, 10);

      expect(repo.listByUserId).toHaveBeenCalledWith('user-uuid-1', 1, 10);
      expect(result.items).toHaveLength(2);
      expect(result.total).toBe(2);
      expect(result.page).toBe(1);
      expect(result.limit).toBe(10);
    });

    it('returns an empty list when the user has no URLs', () => {
      (repo.listByUserId as Mock).mockReturnValue({ rows: [], total: 0 });

      const result = service.listByUser('user-uuid-1', 1, 10);

      expect(result.items).toHaveLength(0);
      expect(result.total).toBe(0);
    });

    it('throws ValidationError when page is less than 1', () => {
      expect(() => service.listByUser('user-uuid-1', 0, 10)).toThrow(ValidationError);
      expect(repo.listByUserId).not.toHaveBeenCalled();
    });

    it('throws ValidationError when page is negative', () => {
      expect(() => service.listByUser('user-uuid-1', -1, 10)).toThrow(ValidationError);
    });

    it('throws ValidationError when limit is less than 1', () => {
      expect(() => service.listByUser('user-uuid-1', 1, 0)).toThrow(ValidationError);
    });

    it('throws ValidationError when limit exceeds 100', () => {
      expect(() => service.listByUser('user-uuid-1', 1, 101)).toThrow(ValidationError);
    });

    it('accepts limit of exactly 100', () => {
      (repo.listByUserId as Mock).mockReturnValue({ rows: [], total: 0 });

      expect(() => service.listByUser('user-uuid-1', 1, 100)).not.toThrow();
    });

    it('accepts limit of exactly 1', () => {
      (repo.listByUserId as Mock).mockReturnValue({ rows: [], total: 0 });

      expect(() => service.listByUser('user-uuid-1', 1, 1)).not.toThrow();
    });

    it('passes correct page and limit to the repository', () => {
      (repo.listByUserId as Mock).mockReturnValue({ rows: [], total: 0 });

      service.listByUser('user-uuid-1', 3, 25);

      expect(repo.listByUserId).toHaveBeenCalledWith('user-uuid-1', 3, 25);
    });
  });

  // =========================================================================
  // Cross-cutting: error types
  // =========================================================================

  describe('error types', () => {
    it('NotFoundError has statusCode 404', () => {
      const err = new NotFoundError('test');
      expect(err.statusCode).toBe(404);
      expect(err.name).toBe('NotFoundError');
    });

    it('ConflictError has statusCode 409', () => {
      const err = new ConflictError('test');
      expect(err.statusCode).toBe(409);
      expect(err.name).toBe('ConflictError');
    });

    it('ValidationError has statusCode 400', () => {
      const err = new ValidationError('test');
      expect(err.statusCode).toBe(400);
      expect(err.name).toBe('ValidationError');
    });

    it('ForbiddenError has statusCode 403', () => {
      const err = new ForbiddenError('test');
      expect(err.statusCode).toBe(403);
      expect(err.name).toBe('ForbiddenError');
    });
  });

  // =========================================================================
  // Edge cases and boundary conditions
  // =========================================================================

  describe('edge cases', () => {
    it('create() — URL with query string and fragment is valid', () => {
      const row = buildUrlRow({ originalUrl: 'https://example.com/path?q=1#section' });
      (repo.updateShortCode as Mock).mockReturnValue(row);

      expect(() =>
        service.create({
          originalUrl: 'https://example.com/path?q=1#section',
          userId: 'user-uuid-1',
        }),
      ).not.toThrow();
    });

    it('create() — URL with port number is valid', () => {
      const row = buildUrlRow({ originalUrl: 'https://example.com:8443/path' });
      (repo.updateShortCode as Mock).mockReturnValue(row);

      expect(() =>
        service.create({
          originalUrl: 'https://example.com:8443/path',
          userId: 'user-uuid-1',
        }),
      ).not.toThrow();
    });

    it('resolveShortCode() — returns cached entry even when isActive=false (caller is responsible for checking)', () => {
      (cache.get as Mock).mockReturnValue({
        shortCode: 'abc123',
        originalUrl: 'https://example.com',
        title: null,
        userId: 'u1',
        isActive: false,
        expiresAt: null,
      });

      const result = service.resolveShortCode('abc123');

      expect(result.isActive).toBe(false);
    });

    it('update() — does not modify expiresAt when key is absent from input', () => {
      const existing = buildUrlRow({ expiresAt: futureDate(3_600_000) });
      (repo.findById as Mock).mockReturnValue(existing);
      (repo.update as Mock).mockReturnValue(existing);

      service.update('url-uuid-1', 'user-uuid-1', { title: 'New Title' });

      expect(repo.update).toHaveBeenCalledWith(
        'url-uuid-1',
        expect.objectContaining({ expiresAt: existing.expiresAt }),
      );
    });

    it('deactivate() — softDelete is called exactly once', () => {
      (repo.findById as Mock).mockReturnValue(buildUrlRow());

      service.deactivate('url-uuid-1', 'user-uuid-1');

      expect(repo.softDelete).toHaveBeenCalledTimes(1);
    });

    it('create() — insertPlaceholder is called before updateShortCode', () => {
      const callOrder: string[] = [];
      (repo.insertPlaceholder as Mock).mockImplementation(() => {
        callOrder.push('insertPlaceholder');
        return { id: 'url-uuid-1', rowid: 1 };
      });
      (repo.updateShortCode as Mock).mockImplementation(() => {
        callOrder.push('updateShortCode');
        return buildUrlRow();
      });

      service.create({ originalUrl: 'https://example.com', userId: 'user-uuid-1' });

      expect(callOrder).toEqual(['insertPlaceholder', 'updateShortCode']);
    });

    it('listByUser() — result contains correct page metadata', () => {
      (repo.listByUserId as Mock).mockReturnValue({ rows: [], total: 50 });

      const result = service.listByUser('user-uuid-1', 2, 20);

      expect(result.page).toBe(2);
      expect(result.limit).toBe(20);
      expect(result.total).toBe(50);
    });
  });
});