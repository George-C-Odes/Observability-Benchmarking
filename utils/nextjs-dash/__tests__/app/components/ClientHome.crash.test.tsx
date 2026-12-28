import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let crash = false;
vi.mock('@/app/components/ServiceHealth', () => ({
  default: function ServiceHealth() {
    if (crash) throw new Error('bad health data');
    return <p>health content</p>;
  },
}));
vi.mock('@/app/components/ScriptRunner', () => ({ default: () => <input aria-label="command" /> }));
vi.mock('@/app/Providers', () => ({
  useDashboardTheme: () => ({ currentTheme: 'dark', setCurrentTheme: vi.fn() }),
}));

import ClientHome from '@/app/components/ClientHome';

describe('ClientHome when a tab crashes', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    crash = true;
    localStorage.clear();
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('names the tab, logs the error and keeps the other tabs working', async () => {
    render(<ClientHome />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Service Health crashed');
    expect(alert).toHaveTextContent('bad health data');
    expect(consoleError).toHaveBeenCalledWith(
      '[client][Tab]',
      'Service Health crashed',
      expect.objectContaining({ message: 'bad health data' }),
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Script Runner' }));
    expect(await screen.findByLabelText('command')).toBeVisible();
  });

  it('brings back only the crashed tab on "Try again"', async () => {
    render(<ClientHome />);
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('tab', { name: 'Script Runner' }));
    fireEvent.change(await screen.findByLabelText('command'), { target: { value: 'typed' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Service Health' }));

    crash = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('health content')).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText('command')).toHaveValue('typed');
  });
});
