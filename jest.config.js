/** Unit tests: pure TypeScript logic + SQLite (via sql.js) — no device needed. */
module.exports = {
  preset: 'jest-expo/android',
  testMatch: ['<rootDir>/src/**/__tests__/**/*.test.ts?(x)'],
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
  testPathIgnorePatterns: ['/node_modules/', '/legacy/', '/rules-tests/'],
};
