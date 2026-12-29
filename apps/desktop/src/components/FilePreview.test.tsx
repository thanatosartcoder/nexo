import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { previewKind } from '@hub/shared';
import { setLocale } from '../i18n';
import { useHub } from '../state/store';
import { PreviewBody } from './FilePreview';

const b64 = (s: string) => Buffer.from(s).toString('base64');
const html = (file: string, data?: string | null) => renderToString(<PreviewBody file={file} data={data} />);
beforeEach(() => setLocale('es'));

describe('file preview', () => {
  it('draws Markdown with its accents, and never as HTML', () => {
    const out = html('docs/plan.md', b64('# Descripción\n\n<img src=x onerror=alert(1)>'));
    expect(out).toContain('Descripción');
    expect(out).not.toContain('<img');
  });
  it('draws images', () => {
    expect(html('a.png', 'QUJD')).toContain('src="data:image/png;base64,QUJD"');
    expect(html('a.SVG', 'QUJD')).toContain('data:image/svg+xml');
  });
  it('says when it loads, is empty or cannot be read', () => {
    expect(html('a.md')).toContain('Cargando');
    expect(html('a.md', '')).toContain('vacío');
    expect(html('a.md', null)).toContain('No se puede mostrar');
  });
  it('knows which files it can show', () => {
    expect(['a.md', 'b.JPG', 'c.ts', 'md', 'x.constructor'].map((f) => previewKind(f)?.kind)).toEqual(['markdown', 'image', undefined, undefined, undefined]);
  });
  it('keeps only the answer of the file that is open', () => {
    useHub.getState().openPreview('t', 'a.md', true);
    useHub.getState().apply({ t: 'task.file', taskId: 't', file: 'b.md', data: 'QQ==' });
    expect(useHub.getState().filePreview).toEqual({ taskId: 't', file: 'a.md', changed: true });
    useHub.getState().apply({ t: 'task.file', taskId: 't', file: 'a.md' });
    expect(useHub.getState().filePreview?.data).toBeNull();
    useHub.getState().closePreview();
  });
});
