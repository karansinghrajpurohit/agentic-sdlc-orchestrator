/**
 * ClickEvent: domain model for a single redirect event — used for analytics.
 */

export interface ClickEvent {
  readonly id: number;
  readonly shortCode: string;
  readonly clickedAt: string;
  readonly userAgent: string | null;
  readonly referer: string | null;
  readonly ipHash: string | null;
}

export interface AnalyticsSummary {
  readonly shortCode: string;
  readonly originalUrl: string;
  readonly totalClicks: number;
  readonly clicksByDay: Record<string, number>;
  readonly topReferers: Array<{ referer: string; count: number }>;
  readonly createdAt: string;
}
