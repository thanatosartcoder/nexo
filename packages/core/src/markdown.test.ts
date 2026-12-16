import { describe, expect, it } from 'vitest';
import { parseInlineMarkdown, parseMarkdown, safeMarkdownUrl, toggleChecklistItem } from '@hub/shared';

describe('Markdown AST parser (@hub/shared)', () => {
  it('parses headings, paragraphs, fenced code blocks, blockquotes and hr', () => {
    const md = [
      '# Título principal',
      '',
      'Un párrafo con **negrita**, *cursiva*, ~~tachado~~ y `código_inline`.',
      '',
      '> Nota importante con **énfasis**',
      '',
      '```php',
      '<?php',
      '$order->created_by = $employee->id;',
      '```',
      '',
      '---',
    ].join('\n');

    const blocks = parseMarkdown(md);
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'blockquote', 'code', 'hr']);
    expect(blocks[0]).toMatchObject({ type: 'heading', level: 1 });
    expect(blocks[3]).toMatchObject({
      type: 'code',
      lang: 'php',
      code: '<?php\n$order->created_by = $employee->id;',
    });
  });

  it('parses GFM tables with column alignments', () => {
    const md = [
      '| Campo | Tipo | Sync |',
      '| :--- | :---: | ---: |',
      '| `created_by` | int | **Sí** |',
      '| `updated_by` | int | No |',
    ].join('\n');

    const blocks = parseMarkdown(md);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      type: 'table',
      align: ['left', 'center', 'right'],
    });
    if (blocks[0]?.type === 'table') {
      expect(blocks[0].headers).toHaveLength(3);
      expect(blocks[0].rows).toHaveLength(2);
    }
  });

  it('aligns GFM checklist indices with toggleChecklistItem even around code blocks', () => {
    const md = [
      '## Criterios',
      '- [ ] Primero',
      '- [x] Segundo con `código`',
      '',
      '```ts',
      'const x = 1;',
      '```',
      '',
      '- [ ] Tercero',
    ].join('\n');

    const blocks = parseMarkdown(md);
    const lists = blocks.filter((b) => b.type === 'list');
    expect(lists).toHaveLength(2);
    if (lists[0]?.type === 'list' && lists[1]?.type === 'list') {
      expect(lists[0].items[0]).toMatchObject({ checked: false, checklistIndex: 0 });
      expect(lists[0].items[1]).toMatchObject({ checked: true, checklistIndex: 1 });
      expect(lists[1].items[0]).toMatchObject({ checked: false, checklistIndex: 2 });
    }
    const toggled = toggleChecklistItem(md, 2);
    expect(toggled).toContain('- [x] Tercero');
  });

  it('blocks unsafe link schemes while allowing http/https links and preserving snake_case', () => {
    expect(safeMarkdownUrl('https://acme.atlassian.net/jira/browse/APP-204')).toBe(
      'https://acme.atlassian.net/jira/browse/APP-204',
    );
    expect(safeMarkdownUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeMarkdownUrl('data:text/html,<script>alert(1)</script>')).toBeUndefined();

    const inlines = parseInlineMarkdown(
      'Revisa [XSS](javascript:alert(1)), [Jira](https://acme.atlassian.net/browse/APP-1) y tenant_connection_id en https://github.com/acme/repo.',
    );
    const links = inlines.filter((n) => n.type === 'link');
    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({ type: 'link', href: 'https://acme.atlassian.net/browse/APP-1' });
    expect(links[1]).toMatchObject({ type: 'link', href: 'https://github.com/acme/repo' });
    // Ensure snake_case was NOT split into italic emphasis
    expect(inlines.some((n) => n.type === 'em')).toBe(false);
  });
});
