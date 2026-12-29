import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { EDITOR_PRESETS, EditorLogo } from './editorPresets';

it('every editor preset has its own name, command and logo', () => {
  for (const key of ['bin', 'name', 'path'] as const) {
    expect(new Set(EDITOR_PRESETS.map((e) => e[key])).size).toBe(EDITOR_PRESETS.length);
  }
  for (const editor of EDITOR_PRESETS) expect(renderToStaticMarkup(<EditorLogo editor={editor} />)).toContain('<path d="M');
});
