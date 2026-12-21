import { defineConfig } from 'vitest/config';

// Config for `npm run ai:batch` only: runs scripts/ai-batch.run.ts, not the tests.
export default defineConfig({
  test: {
    include: ['scripts/ai-batch.run.ts'],
    environment: 'node',
    reporters: ['dot'],
  },
});
