import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

// Two builds from one config:
// - `vite build` rolls the library up from src/index.ts into dist/
//   (declarations are added by the tsc step in package.json).
// - `vite build --mode demo` builds the press room page (index.html)
//   into dist-demo/ with relative asset paths, which is what GitHub
//   Pages deploys. `vite` alone serves that same page for development.
// The press itself has no runtime dependencies, so nothing is external.
export default defineConfig(({ mode }) =>
  mode === 'demo'
    ? {
        base: './',
        build: {
          outDir: 'dist-demo',
          emptyOutDir: true,
          target: 'es2022',
        },
      }
    : {
        build: {
          target: 'es2022',
          sourcemap: true,
          lib: {
            entry: fileURLToPath(new URL('./src/index.ts', import.meta.url)),
            name: 'Bleed',
            formats: ['es', 'cjs'],
            fileName: (format) => (format === 'es' ? 'bleed.js' : 'bleed.cjs'),
          },
        },
        server: {
          port: 5173,
        },
        preview: {
          port: 4173,
        },
        test: {
          environment: 'node',
          include: ['test/**/*.test.ts'],
        },
      },
);
