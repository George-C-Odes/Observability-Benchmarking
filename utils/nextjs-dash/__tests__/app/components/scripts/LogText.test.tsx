import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { LogText } from '@/app/components/scripts/LogText';

const numbered = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i}`);

describe('LogText', () => {
  it.each([1, 99, 100, 101, 350])('shows every one of %i lines once, in order', (count) => {
    const lines = numbered(0, count - 1);
    const { container } = render(<LogText lines={lines} firstLineNumber={37} />);
    expect(container.textContent).toBe(lines.join('\n'));
  });

  it('only changes the first and last block when the log moves on', () => {
    const { container, rerender } = render(
      <LogText lines={numbered(250, 749)} firstLineNumber={250} />,
    );
    const before = [...container.children].map((element) => ({
      element,
      text: element.textContent,
    }));
    rerender(<LogText lines={numbered(251, 750)} firstLineNumber={251} />);
    const after = [...container.children];

    expect(after).toEqual(before.map(({ element }) => element));
    const changed = before.flatMap(({ element, text }, i) =>
      element.textContent === text ? [] : i,
    );
    expect(changed).toEqual([0, before.length - 1]);
    expect(container.textContent).toBe(numbered(251, 750).join('\n'));
  });
});
