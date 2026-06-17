import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts', 'src/integrations/express/index.ts', 'src/integrations/nestjs/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  target: 'node18',
});
