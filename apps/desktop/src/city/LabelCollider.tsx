import { Vector3 } from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { runLabelPass } from './labelPass';
import { labelRegistry, type LabelEntry } from './labelRegistry';

const v = new Vector3();
const out = { x: 0, y: 0, z: 0 };

/** Hides module labels that would stack on screen. Runs only on rendered frames, DOM-only. */
export function LabelCollider() {
  const camera = useThree((s) => s.camera);
  const width = useThree((s) => s.size.width);
  const height = useThree((s) => s.size.height);
  useFrame(() => {
    if (labelRegistry.size === 0) return;
    const project = (e: LabelEntry) => {
      e.obj.getWorldPosition(v);
      v.y += e.anchorY;
      v.project(camera);
      out.x = (v.x * 0.5 + 0.5) * width;
      out.y = (-v.y * 0.5 + 0.5) * height;
      out.z = v.z;
      return out;
    };
    runLabelPass(labelRegistry, project, width, height);
  });
  return null;
}
