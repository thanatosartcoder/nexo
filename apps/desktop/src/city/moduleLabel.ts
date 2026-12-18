import type { t as translate } from '../i18n';

/** Name the city core gives to a folder's loose files (packages/city/src/modules.ts). Kept as data: saved layouts key by it. */
const ROOT_MODULE = '(raíz)'; // i18n-ignore: core data name, translated only when painted

/** Module name as shown: the root group in the UI language, any other name as written. */
export function moduleLabel(name: string, t: typeof translate): string {
  return name === ROOT_MODULE ? t('city.root') : name;
}
