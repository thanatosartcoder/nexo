import { describe, expect, it } from 'vitest';
import { formatMessage } from './format';

describe('formatMessage', () => {
  it('ignores inherited keys such as constructor', () => {
    expect(formatMessage('{constructor}', {})).toBe('{constructor}');
  });
  it('interpolates named params', () => {
    expect(formatMessage('Hola {name}, PR #{n}', { name: 'Ana', n: 42 })).toBe('Hola Ana, PR #42');
  });
  it('keeps unknown placeholders untouched', () => {
    expect(formatMessage('Hi {who}', {})).toBe('Hi {who}');
  });
  it('picks plural branches with Intl.PluralRules', () => {
    const tpl = '{n, plural, one {# archivo} other {# archivos}}';
    expect(formatMessage(tpl, { n: 1 }, 'es')).toBe('1 archivo');
    expect(formatMessage(tpl, { n: 3 }, 'es')).toBe('3 archivos');
    expect(formatMessage('{n, plural, one {# file} other {# files}}', { n: 1 }, 'en')).toBe('1 file');
  });
  it('prefers =N, then zero, then the locale rule, then other', () => {
    const tpl = '{n, plural, =0 {none} zero {zero} one {one} other {many}}';
    expect(formatMessage(tpl, { n: 0 }, 'en')).toBe('none');
    expect(formatMessage('{n, plural, zero {zero} other {many}}', { n: 0 }, 'en')).toBe('zero');
    expect(formatMessage('{n, plural, other {many}}', { n: 1 }, 'en')).toBe('many');
  });
  it('formats # with the locale and expands params inside a branch', () => {
    const tpl = '{n, plural, one {# file in {repo}} other {# files in {repo}}}';
    expect(formatMessage(tpl, { n: 12345, repo: 'web' }, 'en')).toBe('12,345 files in web');
    expect(formatMessage(tpl, { n: 12345, repo: 'web' }, 'es')).toBe('12.345 files in web');
  });
  it('leaves a plural group as-is when its param is not a number', () => {
    expect(formatMessage('{n, plural, other {x}}', {})).toBe('{n, plural, other {x}}');
  });
});
