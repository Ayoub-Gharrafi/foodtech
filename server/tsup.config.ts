import { defineConfig } from 'tsup';

export default defineConfig({
  // seed.js lets the production start script seed without tsx.
  entry: { index: 'src/index.ts', seed: '../prisma/seed.ts' },
  format: ['esm'],
  platform: 'node',
  target: 'node20',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  // The shared workspace package ships TypeScript source, so bundle it in.
  noExternal: ['@foodtech/shared'],
});
