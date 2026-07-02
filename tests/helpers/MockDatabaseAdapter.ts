/**
 * MockDatabaseAdapter: in-memory implementation of IDatabaseAdapter for unit tests.
 * No disk I/O — tests run fast and don't leave artifacts.
 */

import { IDatabaseAdapter } from '../../src/url-shortener/db/IDatabaseAdapter';
import { Url, CreateUrlRequest } from '../../src/url-shortener/models/Url';
import { ClickEvent, AnalyticsSummary } from '../../src/url-shortener/models/ClickEvent';

export class MockDatabaseAdapter implements IDatabaseAdapter {
  private readonly urls: Map<string, Url> = new Map();
  private readonly aliases: Map<string, string> = new Map(); // alias → shortCode
  private readonly clicks: ClickEvent[] = [];
  private nextId = 1;

  public initialize(): void {
    /* no-op */
  }

  public insertUrl(request: CreateUrlRequest, shortCode: string): Url {
    const url: Url = {
      id: this.nextId++,
      shortCode,
      originalUrl: request.originalUrl,
      customAlias: request.customAlias ?? null,
      createdAt: new Date().toISOString(),
      expiresAt: request.expiresAt ?? null,
      isActive: true,
    };
    this.urls.set(shortCode, url);
    if (request.customAlias) {
      this.aliases.set(request.customAlias, shortCode);
    }
    return url;
  }

  public findByShortCode(shortCode: string): Url | null {
    const url = this.urls.get(shortCode);
    return url?.isActive ? url : null;
  }

  public findByCustomAlias(alias: string): Url | null {
    const shortCode = this.aliases.get(alias);
    if (!shortCode) return null;
    return this.findByShortCode(shortCode);
  }

  public deactivateUrl(shortCode: string): boolean {
    const url = this.urls.get(shortCode);
    if (!url) return false;
    this.urls.set(shortCode, { ...url, isActive: false });
    return true;
  }

  public recordClick(
    shortCode: string,
    userAgent: string | null,
    referer: string | null,
    ipHash: string | null,
  ): void {
    this.clicks.push({
      id: this.clicks.length + 1,
      shortCode,
      clickedAt: new Date().toISOString(),
      userAgent,
      referer,
      ipHash,
    });
  }

  public getAnalytics(shortCode: string): AnalyticsSummary | null {
    const url = this.findByShortCode(shortCode);
    if (!url) return null;

    const urlClicks = this.clicks.filter((c) => c.shortCode === shortCode);

    return {
      shortCode,
      originalUrl: url.originalUrl,
      totalClicks: urlClicks.length,
      clicksByDay: {},
      topReferers: [],
      createdAt: url.createdAt,
    };
  }

  public getRecentClicks(shortCode: string, limit: number): ClickEvent[] {
    return this.clicks.filter((c) => c.shortCode === shortCode).slice(-limit);
  }

  public close(): void {
    /* no-op */
  }
}
