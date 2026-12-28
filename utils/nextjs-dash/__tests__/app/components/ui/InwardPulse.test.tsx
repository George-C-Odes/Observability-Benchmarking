import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';

import { InwardPulse } from '@/app/components/ui/InwardPulse';

describe('InwardPulse', () => {
  it('renders an active pulse ring', () => {
    const { container } = render(
      <InwardPulse active color="#1976d2" inset={8} borderRadius={12} durationMs={750} />,
    );

    expect(container.firstChild).toBeTruthy();

    // With reduced motion the ring still shows, but doesn't move.
    const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]);
    const animated = rules.filter((rule) => /animation:[^;]*inwardPulse/.test(rule.cssText));
    expect(animated).toHaveLength(1);
    expect(animated[0].cssText).toMatch(/^@media \(prefers-reduced-motion: no-preference\)/);
  });

  it('renders an inactive pulse ring with custom sx', () => {
    const { container } = render(<InwardPulse active={false} color="#ed6c02" sx={{ top: 0 }} />);

    expect(container.firstChild).toBeTruthy();
  });
});
