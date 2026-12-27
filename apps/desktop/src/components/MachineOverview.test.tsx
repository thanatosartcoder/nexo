import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { LocalModelFit, MachineInfo } from '@hub/shared';
import { MachineOverview, ModelBoundary } from './MachineOverview';

const M: MachineInfo = { totalRamGb: 24, freeRamGb: 13.4, chip: 'Apple M4', unifiedMemory: true, diskFreeGb: 83.5, diskTotalGb: 460.4, vendor: 'Apple', model: 'MacBook Air', formFactor: 'laptop' };
const FITS: LocalModelFit[] = [
  { id: 'gemma4:e4b', cloud: false, needGb: 12.04, fit: 'good', agent: 'yes', notes: [] },
  { id: 'gemma4:31b-cloud', cloud: true, fit: 'unknown', agent: 'unknown', notes: [] },
];
const SUMMARY = 'SUMMARY-LINE';

describe('MachineOverview fallbacks', () => {
  it('without WebGL shows the text summary in place of the 3D view, plus the bars', () => {
    const html = renderToString(<MachineOverview machine={M} fits={FITS} summary={SUMMARY} webglCheck={() => false} />);
    // Once as the visible fallback, once as the sr-only summary.
    expect(html.split(SUMMARY)).toHaveLength(3);
    expect(html).toContain('gemma4:e4b');
    expect(html).toContain('12.0 GB');
    expect(html).not.toContain('gemma4:31b-cloud');
    expect(html).toContain('width:44.2%'); // RAM in use
    expect(html).toContain('width:81.9%'); // disk in use
    expect(html).toContain('left:50.2%'); // model tick
  });
  it('while the 3D chunk loads, the Suspense fallback is the text summary', () => {
    const html = renderToString(<MachineOverview machine={M} fits={FITS} summary={SUMMARY} webglCheck={() => true} />);
    expect(html.split(SUMMARY)).toHaveLength(3);
    expect(html).toContain('width:44.2%');
  });
  it('the error boundary swaps a failed 3D view for the fallback', () => {
    expect(ModelBoundary.getDerivedStateFromError()).toEqual({ failed: true });
    const b = new ModelBoundary({ fallback: <p>{SUMMARY}</p>, children: <span>3D</span> });
    expect(renderToString(<>{b.render()}</>)).toContain('3D');
    b.state = { failed: true };
    const html = renderToString(<>{b.render()}</>);
    expect(html).toContain(SUMMARY);
    expect(html).not.toContain('3D');
  });
});
