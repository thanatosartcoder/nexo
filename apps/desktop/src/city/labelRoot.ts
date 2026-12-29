import type { ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

export interface LabelRoot {
  el: HTMLElement;
  render(node: ReactNode): void;
  detach(): void;
}

/**
 * One DOM label over the canvas, with its own element and React root. An element must never be reused
 * for a second root: React finishes unmounting the first one later and wipes what the second painted.
 */
export function attachLabel(parent: Node, el: HTMLElement = document.createElement('div'), root: Root = createRoot(el)): LabelRoot {
  parent.appendChild(el);
  return {
    el,
    render: (node) => root.render(node),
    detach: () => {
      el.remove();
      // Called while React is committing, when a root cannot be unmounted yet.
      queueMicrotask(() => root.unmount());
    },
  };
}
