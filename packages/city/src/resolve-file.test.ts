import { describe, expect, it } from 'vitest';
import { resolveImportFile, type FileResolveContext } from './resolve-file';

const ctx: FileResolveContext = {
  files: new Set([
    'packages/core/src/orchestrator.ts',
    'packages/core/src/index.ts',
    'packages/core/src/util/index.ts',
    'packages/shared/src/index.ts',
    'packages/shared/src/types.ts',
    'src/components/Button.tsx',
    'app/services/sync.py',
    'app/services/__init__.py',
    'app/models.py',
    'src/Domain/User.php',
  ]),
  packages: new Map([
    ['@hub/shared', 'packages/shared'],
    ['@hub/core', 'packages/core'],
  ]),
  psr4: [{ prefix: 'App\\', dir: 'src' }],
};

describe('resolveImportFile', () => {
  it('resolves relative TS imports with implicit extension, .js specifiers and index files', () => {
    expect(resolveImportFile('packages/core/src/index.ts', './orchestrator', ctx)).toBe('packages/core/src/orchestrator.ts');
    expect(resolveImportFile('packages/core/src/index.ts', './orchestrator.js', ctx)).toBe('packages/core/src/orchestrator.ts');
    expect(resolveImportFile('packages/core/src/index.ts', './util', ctx)).toBe('packages/core/src/util/index.ts');
  });

  it('resolves workspace packages to their entry or subpath', () => {
    expect(resolveImportFile('packages/core/src/orchestrator.ts', '@hub/shared', ctx)).toBe('packages/shared/src/index.ts');
    expect(resolveImportFile('packages/core/src/orchestrator.ts', '@hub/shared/types', ctx)).toBe('packages/shared/src/types.ts');
  });

  it('resolves "@/" aliases, Python modules and PSR-4 classes', () => {
    expect(resolveImportFile('src/App.tsx', '@/components/Button', ctx)).toBe('src/components/Button.tsx');
    expect(resolveImportFile('app/main.py', 'app.services.sync', ctx)).toBe('app/services/sync.py');
    expect(resolveImportFile('app/services/sync.py', '..models', ctx)).toBe('app/models.py');
    expect(resolveImportFile('app/main.py', 'app.services', ctx)).toBe('app/services/__init__.py');
    expect(resolveImportFile('src/Http/Controller.php', 'App\\Domain\\User', ctx)).toBe('src/Domain/User.php');
  });

  it('returns undefined for external packages and missing files', () => {
    expect(resolveImportFile('packages/core/src/index.ts', 'react', ctx)).toBeUndefined();
    expect(resolveImportFile('packages/core/src/index.ts', './nope', ctx)).toBeUndefined();
  });
});
