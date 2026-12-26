import { beforeEach, describe, expect, it } from 'vitest';
import type { RankId } from '@hub/shared';
import { setLocale } from '../i18n';
import { achievementName, cosmeticDescription, rankName, rankUnlocks, xpLabel } from './gameLabels';

describe('game labels', () => {
  beforeEach(async () => setLocale('en', { persist: false }));

  it('translates known ids', () => {
    expect(rankName('aldea', 'x')).not.toBe('x');
    expect(achievementName('saver', 'x')).not.toBe('x');
  });

  it('uses the fallback for ids that are only inherited object properties', () => {
    for (const id of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
      expect(achievementName(id, 'fb')).toBe('fb');
      expect(cosmeticDescription(id, 'fb')).toBe('fb');
      expect(rankName(id as RankId, 'fb')).toBe('fb');
      expect(rankUnlocks(id as RankId, 'fb')).toBe('fb');
      expect(xpLabel(id, 'fb')).toBe('fb');
    }
  });
});
