import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LazyTabPanel } from '@/app/components/ui/LazyTabPanel';

afterEach(() => vi.restoreAllMocks());

it('downloads the tab again when its code failed to load', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const load = vi
    .fn()
    .mockRejectedValueOnce(new Error('Failed to load chunk'))
    .mockResolvedValue({ default: () => <p>logs content</p> });
  render(<LazyTabPanel label="Logs" load={load} index={4} active visited />);

  expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load chunk');
  expect(screen.getByRole('button', { name: 'Reload page' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

  expect(await screen.findByText('logs content')).toBeVisible();
  expect(load).toHaveBeenCalledTimes(2);
});

it('loads nothing before the first visit and keeps the content when hidden', async () => {
  const load = vi.fn().mockResolvedValue({ default: () => <p>logs content</p> });
  const props = { label: 'Logs', load, index: 4 };
  const { rerender } = render(<LazyTabPanel {...props} active={false} visited={false} />);
  expect(load).not.toHaveBeenCalled();

  rerender(<LazyTabPanel {...props} active visited />);
  const content = await screen.findByText('logs content');
  rerender(<LazyTabPanel {...props} active={false} visited />);
  expect(screen.getByText('logs content')).toBe(content);
  expect(content).not.toBeVisible();
  expect(load).toHaveBeenCalledTimes(1);
});
