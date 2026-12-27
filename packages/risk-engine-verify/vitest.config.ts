import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // cli.ts and openMeteo.ts talk to the network; exportFixture.ts is a dev script.
      exclude: ['src/types.ts', 'src/index.ts', 'src/cli.ts', 'src/exportFixture.ts'],
      reporter: ['text', 'html'],
      thresholds: { lines: 95, functions: 95, branches: 95, statements: 95 },
    },
  },
});
