import { describe, expect, it } from 'vitest';
import { openDb } from '@hub/db';
import { CityService } from './city';
import { gitRepo } from './test-helpers';

describe('CityService.onComputed', () => {
  it('does not fail a refresh when the hook throws', async () => {
    const city = new CityService(openDb(':memory:'), gitRepo(), () => {});
    city.onComputed = () => {
      throw new Error('index down');
    };
    await expect(city.refresh()).resolves.toBeUndefined();
    expect(city.buildings.length).toBeGreaterThan(0);
  });
});
