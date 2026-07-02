/**
 * API integration tests: tests the full Express app with a real SQLite database.
 * Uses a temp database file per test suite run to avoid state pollution.
 */

import request from 'supertest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { createApp } from '../../../src/url-shortener/app';
import type { Express } from 'express';

describe('URL Shortener API (Integration)', () => {
  let app: Express;
  let dbPath: string;

  beforeAll(() => {
    // Use a temp file so each test run gets a clean database
    dbPath = path.join(os.tmpdir(), `test-urls-${Date.now()}.db`);
    app = createApp(dbPath);
  });

  afterAll(() => {
    // SQLite WAL mode creates -shm and -wal files — clean all of them
    for (const suffix of ['', '-shm', '-wal']) {
      const p = dbPath + suffix;
      try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch { /* ignore */ }
    }
  });

  describe('POST /api/urls', () => {
    it('creates a short URL and returns 201 with the short code', async () => {
      const res = await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'https://example.com/very/long/path' });

      expect(res.status).toBe(201);
      expect(res.body.shortCode).toBeDefined();
      expect(res.body.shortUrl).toContain(res.body.shortCode);
      expect(res.body.originalUrl).toBe('https://example.com/very/long/path');
    });

    it('creates a short URL with a custom alias', async () => {
      const res = await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'https://example.com', customAlias: 'my-test-link' });

      expect(res.status).toBe(201);
      expect(res.body.shortCode).toBe('my-test-link');
    });

    it('returns 400 for an invalid URL', async () => {
      const res = await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'not-a-url' });

      expect(res.status).toBe(400);
      expect(res.body.error).toBeDefined();
    });

    it('returns 400 for a missing originalUrl', async () => {
      const res = await request(app).post('/api/urls').send({});

      expect(res.status).toBe(400);
    });

    it('returns 400 when custom alias is already taken', async () => {
      await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'https://first.com', customAlias: 'taken-alias' });

      const res = await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'https://second.com', customAlias: 'taken-alias' });

      expect(res.status).toBe(400);
    });
  });

  describe('GET /:code (redirect)', () => {
    it('redirects to the original URL with 301', async () => {
      const create = await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'https://example.com/target' });

      const res = await request(app)
        .get(`/${create.body.shortCode}`)
        .redirects(0);

      expect(res.status).toBe(301);
      expect(res.headers.location).toBe('https://example.com/target');
    });

    it('redirects using a custom alias', async () => {
      await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'https://alias-target.com', customAlias: 'redirect-test' });

      const res = await request(app).get('/redirect-test').redirects(0);

      expect(res.status).toBe(301);
      expect(res.headers.location).toBe('https://alias-target.com');
    });

    it('returns 404 for a non-existent short code', async () => {
      const res = await request(app).get('/nonexistent123').redirects(0);
      expect(res.status).toBe(404);
    });
  });

  describe('GET /api/urls/:code/analytics', () => {
    it('returns analytics for a short URL after clicks', async () => {
      const create = await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'https://analytics-test.com' });

      const code = create.body.shortCode as string;

      // Generate 2 clicks
      await request(app).get(`/${code}`).redirects(0);
      await request(app).get(`/${code}`).redirects(0);

      const res = await request(app).get(`/api/urls/${code}/analytics`);

      expect(res.status).toBe(200);
      expect(res.body.shortCode).toBe(code);
      expect(res.body.totalClicks).toBe(2);
    });

    it('returns 404 for analytics on a non-existent code', async () => {
      const res = await request(app).get('/api/urls/ghost-code/analytics');
      expect(res.status).toBe(404);
    });
  });

  describe('DELETE /api/urls/:code', () => {
    it('deactivates a URL and returns 204', async () => {
      const create = await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'https://to-delete.com' });

      const code = create.body.shortCode as string;
      const deleteRes = await request(app).delete(`/api/urls/${code}`);
      expect(deleteRes.status).toBe(204);

      // Verify it's gone
      const redirectRes = await request(app).get(`/${code}`).redirects(0);
      expect(redirectRes.status).toBe(404);
    });
  });
});
