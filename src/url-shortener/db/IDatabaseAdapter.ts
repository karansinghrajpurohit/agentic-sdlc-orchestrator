/**
 * IDatabaseAdapter: database abstraction interface (DIP).
 *
 * UrlService and AnalyticsService depend on this interface, not on
 * SqliteAdapter directly. This enables:
 * - Unit tests to inject an in-memory mock
 * - Future migration to PostgreSQL without changing service code
 */

import { Url, CreateUrlRequest } from '../models/Url';
import { ClickEvent, AnalyticsSummary } from '../models/ClickEvent';

export interface IDatabaseAdapter {
  /** Creates the schema if it doesn't exist */
  initialize(): void;

  insertUrl(request: CreateUrlRequest, shortCode: string): Url;
  findByShortCode(shortCode: string): Url | null;
  findByCustomAlias(alias: string): Url | null;
  deactivateUrl(shortCode: string): boolean;

  recordClick(shortCode: string, userAgent: string | null, referer: string | null, ipHash: string | null): void;
  getAnalytics(shortCode: string): AnalyticsSummary | null;
  getRecentClicks(shortCode: string, limit: number): ClickEvent[];

  close(): void;
}
