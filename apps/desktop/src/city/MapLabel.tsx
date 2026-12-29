import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Vector3, type Camera, type Group } from 'three';
import { attachLabel, type LabelRoot } from './labelRoot';

const v = new Vector3();

interface Placed {
  x: number;
  y: number;
  z: number;
}

/** Moves the label over its anchor. Touches the DOM only when it moved: it runs on every rendered frame. */
function place(el: HTMLElement, last: Placed, anchor: Group, camera: Camera, width: number, height: number, near: number, far: number): void {
  camera.updateMatrixWorld();
  anchor.updateWorldMatrix(true, false);
  v.setFromMatrixPosition(anchor.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
  const behind = v.z > 0;
  v.applyMatrix4(camera.projectionMatrix);
  const x = ((v.x + 1) * width) / 2;
  const y = ((1 - v.y) * height) / 2;
  const z = behind ? NaN : Math.round(near + ((far - near) * (v.z + 1)) / 2);
  if (Math.abs(x - last.x) < 0.001 && Math.abs(y - last.y) < 0.001 && Object.is(z, last.z)) return;
  last.x = x;
  last.y = y;
  last.z = z;
  el.style.display = behind ? 'none' : 'block';
  el.style.transform = `translate3d(${x}px,${y}px,0)`;
  if (!behind) el.style.zIndex = String(z);
}

/** HTML pinned to a point of the 3D map. `zIndexRange` is [nearest, farthest]. Context does not reach the children. */
export function MapLabel({
  position,
  center = false,
  zIndexRange: [near, far],
  style,
  children,
}: {
  position: [number, number, number];
  center?: boolean;
  zIndexRange: [number, number];
  style?: CSSProperties;
  children: ReactNode;
}) {
  const canvas = useThree((s) => s.gl.domElement);
  const camera = useThree((s) => s.camera);
  const width = useThree((s) => s.size.width);
  const height = useThree((s) => s.size.height);
  const invalidate = useThree((s) => s.invalidate);
  const anchor = useRef<Group>(null);
  const label = useRef<LabelRoot>(null);
  const placed = useRef<Placed>({ x: Infinity, y: 0, z: 0 });

  useLayoutEffect(() => {
    if (!canvas.parentNode) return;
    const own = attachLabel(canvas.parentNode);
    own.el.style.cssText = 'position:absolute;top:0;left:0;display:none';
    label.current = own;
    placed.current.x = Infinity;
    invalidate();
    return () => {
      label.current = null;
      own.detach();
    };
  }, [canvas, invalidate]);

  useLayoutEffect(() => {
    label.current?.render(<div style={{ position: 'absolute', transform: center ? 'translate(-50%,-50%)' : undefined, ...style }}>{children}</div>);
  });

  useFrame(() => {
    if (label.current && anchor.current) place(label.current.el, placed.current, anchor.current, camera, width, height, near, far);
  });

  return <group ref={anchor} position={position} />;
}
