import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Logo } from './IconRail';

describe('<Logo>', () => {
  it('follows the theme accent and exposes the nexo-logo id', () => {
    const out = renderToString(<Logo />);
    expect(out).toContain('var(--logo-a)');
    expect(out).toContain('var(--logo-b)');
    expect(out).toContain('id="nexo-logo"');
  });
});
