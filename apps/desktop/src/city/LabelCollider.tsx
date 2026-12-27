import { Vector3 } from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { labelSize, visibleLabels, type LabelItem } from './labelCollision';
import { labelRegistry } from './labelRegistry';

const v = new Vector3();

/** Hides module labels that would stack on screen. Runs only on rendered frames (demand loop), DOM-only. */
export function LabelCollider() {
  const camera = useThree((s) => s.camera);
  const width = useThree((s) => s.size.width);
  const height = useThree((s) => s.size.height);
  useFrame(() => {
    if (labelRegistry.size === 0) return;
    const items: LabelItem[] = [];
    for (const [id, e] of labelRegistry) {
      e.obj.getWorldPosition(v);
      v.y += e.anchorY;
      v.project(camera);
      const { w, h } = labelSize(e.chars);
      items.push({ id, x: (v.x * 0.5 + 0.5) * width, y: (-v.y * 0.5 + 0.5) * height, w, h, priority: e.priority, always: e.always });
    }
    const shown = visibleLabels(items);
    for (const [id, e] of labelRegistry) {
      if (!e.el) continue;
      const on = shown.has(id);
      const op = on ? '1' : '0';
      if (e.el.style.opacity !== op) e.el.style.opacity = op;
    }
  });
  return null;
}
