/** Image types the preview shows, by extension. SVG is drawn through an `<img>`, where its scripts don't run. */
const IMAGES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };

export type PreviewKind = { kind: 'markdown' } | { kind: 'image'; mime: string };

/** How Nexo can show a file by its name, or undefined when it only opens in the editor. */
export function previewKind(path: string): PreviewKind | undefined {
  const ext = /\.([a-z]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '';
  if (ext === 'md' || ext === 'markdown') return { kind: 'markdown' };
  return Object.hasOwn(IMAGES, ext) ? { kind: 'image', mime: IMAGES[ext]! } : undefined;
}
