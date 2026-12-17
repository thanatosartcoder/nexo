import { describe, expect, it } from 'vitest';
import { docOf, splitTerms, symbolsOf } from './symbols';

describe('symbolsOf', () => {
  it('reads JS/TS exports, re-exports and top-level PascalCase components', () => {
    const src = [
      'export default async function boot() {}',
      'export abstract class PromptLibrary {}',
      'export const MAX_RULES = 3, other = 1;',
      'export interface RuleInput {}',
      'export type Scope = string;',
      'export enum Kind { A }',
      'export { a as alias, b };',
      'function Panel() { return null }',
      'const Card = (p) => null;',
      'function helper() {}',
    ].join('\n');
    expect(symbolsOf('x.tsx', src)).toEqual(['boot', 'PromptLibrary', 'MAX_RULES', 'other', 'RuleInput', 'Scope', 'Kind', 'alias', 'b', 'Panel', 'Card']);
  });

  it('only collects extra declarators at top level and handles default class / type re-exports', () => {
    expect(symbolsOf('a.ts', 'export const f = (a, b = 2) => a;')).toEqual(['f']);
    expect(symbolsOf('a.ts', 'export const x = foo(a, b = 1);')).toEqual(['x']);
    expect(symbolsOf('a.ts', 'export const MAX_RULES = 3, other = 1;')).toEqual(['MAX_RULES', 'other']);
    expect(symbolsOf('a.ts', 'export default class extends Foo {}')).toEqual([]);
    expect(symbolsOf('a.ts', 'export { type T, v };')).toEqual(['T', 'v']);
  });

  it('reads Python top-level defs and classes, skipping private ones and methods', () => {
    expect(symbolsOf('m.py', 'def run():\n  pass\nclass Repo:\n    def save(self): pass\ndef _hidden(): pass\n')).toEqual(['run', 'Repo']);
  });

  it('reads PHP classes, interfaces, traits, enums and functions', () => {
    const php = '<?php\nfinal class UserService {\n  public function store() {}\n  private function x() {}\n}\ninterface Repo {}\ntrait Logs {}\nenum Status {}\nfunction helper() {}\n';
    expect(symbolsOf('a.php', php)).toEqual(['UserService', 'store', 'Repo', 'Logs', 'Status', 'helper']);
  });

  it('caps at 30 names and ignores unsupported languages', () => {
    const many = Array.from({ length: 40 }, (_, i) => `export const v${i} = ${i};`).join('\n');
    expect(symbolsOf('a.ts', many)).toHaveLength(30);
    expect(symbolsOf('a.go', 'func Main() {}')).toEqual([]);
  });
});

describe('docOf', () => {
  it('takes the first JSDoc / block / line comment, skipping shebang and licenses', () => {
    expect(docOf('a.ts', '#!/usr/bin/env node\n/**\n * Reusable prompts and rules\n * for agents.\n */\nexport {}')).toBe('Reusable prompts and rules for agents.');
    expect(docOf('a.ts', '/* Copyright 2026 Foo. MIT License */\n// Real description\n// second line\nexport {}')).toBe('Real description second line');
    expect(docOf('a.ts', 'export const x = 1; // trailing')).toBeUndefined();
  });

  it('reads Python docstrings and # comments, and cuts at 200 characters', () => {
    expect(docOf('m.py', '"""Sync the repo."""\nimport os')).toBe('Sync the repo.');
    expect(docOf('m.py', '# Utility\n# helpers\nimport os')).toBe('Utility helpers');
    expect(docOf('a.ts', `// ${'x'.repeat(300)}`)!.length).toBe(200);
  });
});

describe('splitTerms', () => {
  it('splits paths, punctuation and camelCase into lowercase words, keeping the original word', () => {
    expect(splitTerms('packages/core/src/promptLibrary.ts')).toBe('packages core src promptlibrary prompt library ts');
    expect(splitTerms('PromptLibrary resolveEffectiveRules')).toBe('promptlibrary prompt library resolveeffectiverules resolve effective rules');
  });
});

describe('docOf directives and splitTerms accents', () => {
  it('skips leading use-client / use-server directives before the first comment', () => {
    expect(docOf('a.tsx', "'use client';\n\n/** Panel of totals. */\nexport const A = 1;\n")).toBe('Panel of totals.');
    expect(docOf('a.ts', '"use server"\n// Actions\nexport const b = 1;')).toBe('Actions');
  });

  it('strips accents so they match the reader normalization', () => {
    expect(splitTerms('configuración/CálculoTotal.ts')).toBe('configuracion calculototal calculo total ts');
  });
});
