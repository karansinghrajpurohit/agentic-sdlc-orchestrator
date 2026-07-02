import type { Config } from 'jest';

const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: ['<rootDir>/tests/**/*.test.ts'],
  moduleNameMapper: {
    '^@orchestrator/(.*)$': '<rootDir>/src/orchestrator/$1',
    '^@url-shortener/(.*)$': '<rootDir>/src/url-shortener/$1',
    '^@shared/(.*)$': '<rootDir>/src/shared/$1',
    '^@scenarios/(.*)$': '<rootDir>/src/scenarios/$1',
  },
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.d.ts',
    '!src/main.ts',
  ],
  coverageDirectory: 'coverage',
  coverageReporters: ['text', 'lcov', 'html'],
  coverageThreshold: {
    global: {
      branches: 70,
      functions: 75,
      lines: 75,
      statements: 75,
    },
  },
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: './tsconfig.test.json' }],
  },
  testTimeout: 30000,
};

export default config;
