import type { PlatformFeature } from '@hub/shared';

/** What this version cannot do on the system yet (docs/PACKAGING.md). */
export function unsupportedFeatures(os: NodeJS.Platform = process.platform): PlatformFeature[] {
  return os === 'win32' ? ['terminal', 'browser', 'claudeQuota'] : [];
}
