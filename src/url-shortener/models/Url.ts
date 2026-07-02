import { z } from 'zod';

/**
 * Zod schema representing a URL record as stored in the database.
 */
export const UrlRecordSchema = z.object({
  id: z.number().int().positive(),
  short_code: z.string().min(1).max(100),
  original_url: z.string().url(),
  custom_alias: z.string().min(3).max(50).nullable(),
  api_key_id: z.number().int().positive(),
  created_at: z.string(),
  expires_at: z.string().nullable(),
  is_active: z.number().int().min(0).max(1),
});

/**
 * TypeScript type inferred from UrlRecordSchema.
 */
export type UrlRecord = z.infer<typeof UrlRecordSchema>;

/**
 * Zod schema for a URL record enriched with click count from the view.
 */
export const UrlRecordWithClicksSchema = UrlRecordSchema.extend({
  total_clicks: z.number().int().min(0).default(0),
});

/**
 * TypeScript type for a URL record with click count.
 */
export type UrlRecordWithClicks = z.infer<typeof UrlRecordWithClicksSchema>;

/**
 * Zod schema for the POST /shorten request body.
 */
export const ShortenRequestSchema = z.object({
  original_url: z
    .string({ required_error: 'original_url is required' })
    .url({ message: 'original_url must be a valid URL' })
    .max(2048, { message: 'original_url must not exceed 2048 characters' }),
  custom_alias: z
    .string()
    .regex(/^[a-zA-Z0-9]{3,50}$/, {
      message: 'custom_alias must be alphanumeric and between 3 and 50 characters',
    })
    .optional(),
  expires_at: z
    .string()
    .datetime({ message: 'expires_at must be a valid ISO 8601 datetime' })
    .refine(
      (val) => new Date(val) > new Date(),
      { message: 'expires_at must be a future datetime' }
    )
    .optional(),
});

/**
 * TypeScript type inferred from ShortenRequestSchema.
 */
export type ShortenRequest = z.infer<typeof ShortenRequestSchema>;

/**
 * Zod schema for the POST /shorten response body.
 */
export const ShortenResponseSchema = z.object({
  short_code: z.string(),
  short_url: z.string().url(),
  original_url: z.string().url(),
  custom_alias: z.string().nullable(),
  expires_at: z.string().nullable(),
  created_at: z.string(),
});

/**
 * TypeScript type inferred from ShortenResponseSchema.
 */
export type ShortenResponse = z.infer<typeof ShortenResponseSchema>;

/**
 * Zod schema for URL metadata response (GET /links/:code).
 */
export const UrlMetadataResponseSchema = z.object({
  id: z.number().int().positive(),
  short_code: z.string(),
  short_url: z.string().url(),
  original_url: z.string().url(),
  custom_alias: z.string().nullable(),
  created_at: z.string(),
  expires_at: z.string().nullable(),
  is_active: z.boolean(),
  total_clicks: z.number().int().min(0),
});

/**
 * TypeScript type inferred from UrlMetadataResponseSchema.
 */
export type UrlMetadataResponse = z.infer<typeof UrlMetadataResponseSchema>;

/**
 * Possible lifecycle states for a URL record.
 */
export const enum UrlStatus {
  Active = 'active',
  Expired = 'expired',
  Deleted = 'deleted',
}

/**
 * Derives the {@link UrlStatus} from a URL record at a given point in time.
 *
 * @param record - The URL record to evaluate.
 * @param now    - Optional reference timestamp; defaults to current UTC time.
 * @returns The computed status of the URL.
 */
export function getUrlStatus(record: UrlRecord, now: Date = new Date()): UrlStatus {
  if (record.is_active === 0) {
    return UrlStatus.Deleted;
  }
  if (record.expires_at !== null && new Date(record.expires_at) <= now) {
    return UrlStatus.Expired;
  }
  return UrlStatus.Active;
}

/**
 * Returns true if the URL record is accessible (active and not expired).
 *
 * @param record - The URL record to check.
 * @param now    - Optional reference timestamp; defaults to current UTC time.
 */
export function isUrlAccessible(record: UrlRecord, now: Date = new Date()): boolean {
  return getUrlStatus(record, now) === UrlStatus.Active;
}

/**
 * Serializes a raw SQLite row into a typed {@link UrlRecord}.
 * Validates the row shape against {@link UrlRecordSchema} and throws on failure.
 *
 * @param row - Raw row object from the database.
 * @returns A validated {@link UrlRecord}.
 * @throws {z.ZodError} if the row does not conform to the schema.
 */
export function parseUrlRecord(row: unknown): UrlRecord {
  return UrlRecordSchema.parse(row);
}

/**
 * Serializes a raw SQLite row into a typed {@link UrlRecordWithClicks}.
 * Validates the row shape against {@link UrlRecordWithClicksSchema} and throws on failure.
 *
 * @param row - Raw row object from the database (joined with click count view).
 * @returns A validated {@link UrlRecordWithClicks}.
 * @throws {z.ZodError} if the row does not conform to the schema.
 */
export function parseUrlRecordWithClicks(row: unknown): UrlRecordWithClicks {
  return UrlRecordWithClicksSchema.parse(row);
}