import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { ScriptCard } from '@/app/components/scripts/ScriptCard';

const script = {
  name: 'Build All',
  description: 'Build every dashboard image',
  command: 'docker compose build',
  category: 'build-img' as const,
};

describe('ScriptCard', () => {
  it('renders script details and fires actions', async () => {
    const user = userEvent.setup();
    const onCopy = vi.fn();
    const onExecute = vi.fn();

    render(
      <ScriptCard
        script={script}
        starting={false}
        color="primary"
        copied={false}
        blockedReason={null}
        onCopy={onCopy}
        onExecute={onExecute}
      />,
    );

    expect(screen.getByText('Build All')).toBeInTheDocument();
    expect(screen.getByText('Build every dashboard image')).toBeInTheDocument();
    // Can be opened with the keyboard and by touch, unlike a tooltip.
    const command = screen.getByText('docker compose build');
    expect(command).not.toBeVisible();
    await user.click(screen.getByText('Show command'));
    expect(command).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Copy command for Build All' }));
    await user.click(screen.getByRole('button', { name: 'Execute Build All' }));

    expect(onCopy).toHaveBeenCalledOnce();
    expect(onExecute).toHaveBeenCalledOnce();
  });

  it('shows executing state and respects disablement', () => {
    render(
      <ScriptCard
        script={script}
        starting
        color="success"
        copied
        blockedReason="Busy"
        onCopy={vi.fn()}
        onExecute={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Executing... Build All' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(
      screen.getByRole('button', { name: 'Copied command for Build All' }),
    ).toBeInTheDocument();
  });
});
