import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared'), '@cf': resolve('src'), '@skills': resolve('skills') } },
  test: {
    include: ['tests/**/*.test.ts', 'tests/**/*.test.js'],
    environment: 'node',
    testTimeout: 20000,
  },
});
