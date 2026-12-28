import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useStickToBottom } from '@/app/hooks/useStickToBottom';

function Log({
  lines,
  onFollowingChange,
}: {
  lines: string[];
  onFollowingChange?: (following: boolean) => void;
}) {
  const stickToBottom = useStickToBottom(lines, onFollowingChange);
  return (
    <div data-testid="log" {...stickToBottom}>
      {lines.join('\n')}
    </div>
  );
}

describe('useStickToBottom', () => {
  it('remembers that the user scrolled up while its tab is hidden', () => {
    const size = { clientHeight: 100, scrollHeight: 1000 };
    const { rerender } = render(<Log lines={['a']} />);
    const box = screen.getByTestId('log');
    Object.defineProperties(box, {
      clientHeight: { get: () => size.clientHeight },
      scrollHeight: { get: () => size.scrollHeight },
    });
    box.scrollTop = 200;
    fireEvent.scroll(box);

    // An element in a hidden tab has no size.
    Object.assign(size, { clientHeight: 0, scrollHeight: 0 });
    rerender(<Log lines={['a', 'b']} />);
    Object.assign(size, { clientHeight: 100, scrollHeight: 1020 });
    box.scrollTop = 200;
    rerender(<Log lines={['a', 'b', 'c']} />);
    expect(box.scrollTop).toBe(200);
  });

  it('reports when the user stops and resumes following', () => {
    const size = { clientHeight: 100, scrollHeight: 1000 };
    const onChange = vi.fn();
    const { rerender, unmount } = render(<Log lines={['a']} onFollowingChange={onChange} />);
    const box = screen.getByTestId('log');
    Object.defineProperties(box, {
      clientHeight: { get: () => size.clientHeight },
      scrollHeight: { get: () => size.scrollHeight },
    });
    const scrollTo = (top: number) => {
      onChange.mockClear();
      box.scrollTop = top;
      fireEvent.scroll(box);
    };

    scrollTo(200);
    expect(onChange.mock.calls).toEqual([[false]]);
    scrollTo(100);
    expect(onChange).not.toHaveBeenCalled();
    scrollTo(900);
    expect(onChange.mock.calls).toEqual([[true]]);

    // Replaced content that fits the box ends at the bottom without a scroll event.
    scrollTo(200);
    onChange.mockClear();
    size.scrollHeight = 100;
    box.scrollTop = 0;
    rerender(<Log lines={['new']} onFollowingChange={onChange} />);
    expect(onChange.mock.calls).toEqual([[true]]);

    // A new listener learns the current state.
    size.scrollHeight = 1000;
    scrollTo(200);
    const nextListener = vi.fn();
    rerender(<Log lines={['new']} onFollowingChange={nextListener} />);
    expect(nextListener.mock.calls).toEqual([[false]]);

    unmount();
    expect(nextListener.mock.calls).toEqual([[false], [true]]);
  });
});
