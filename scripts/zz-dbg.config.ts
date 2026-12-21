import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['scripts/zz-dbg.run.ts'], environment: 'node' } });
