/**
 * appConfig: centralizes environment variable access.
 * All env vars are read once here — nothing reads process.env directly elsewhere.
 */

import * as dotenv from 'dotenv';
dotenv.config();

export const appConfig = {
  port: parseInt(process.env.PORT ?? '3000', 10),
  baseUrl: process.env.BASE_URL ?? 'http://localhost:3000',
  dbPath: process.env.DB_PATH ?? './data/urls.db',
  nodeEnv: process.env.NODE_ENV ?? 'development',
} as const;
