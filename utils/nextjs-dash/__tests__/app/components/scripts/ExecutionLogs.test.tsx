import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ExecutionLogs } from '@/app/components/scripts/ExecutionLogs';

function props() {
  return {
    sseConnected: false,
    showStreamIssueChip: false,
    reconnectCount: 0,
    showEventLogs: true,
    statusPulseOn: false,
    maxExecutionLogLines: 500,
    eventLogs: ['starting', 'finished'],
    firstLogLineNumber: 0,
    clearEventLogs: vi.fn(),
    onFollowingChange: vi.fn(),
    resetBlocked: false,
    onReset: vi.fn(),
    onToggle: vi.fn(),
  };
}

/** The scrolling box comes first; the block of text inside it has the same content. */
const logBox = () =>
  screen.getAllByText((_text, element) => element?.textContent === 'starting\nfinished')[0];

describe('ExecutionLogs', () => {
  it('renders ordered output and keeps clearing text separate from resetting the job', () => {
    const input = props();
    render(<ExecutionLogs {...input} />);
    expect(logBox()).toBeInTheDocument();
    expect(screen.getByText('2 lines')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear Text' }));
    expect(input.clearEventLogs).toHaveBeenCalledOnce();
    expect(input.onReset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Reset execution state/ }));
    expect(input.onReset).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Hide execution logs' }));
    expect(input.onToggle).toHaveBeenCalledOnce();
  });

  it('shows empty output, connection changes, and stream issue counts', () => {
    const input = { ...props(), eventLogs: [], showStreamIssueChip: true };
    const { rerender } = render(<ExecutionLogs {...input} />);
    expect(screen.getByText('—')).toBeVisible();
    expect(screen.getByText('0 lines')).toBeInTheDocument();
    expect(screen.getByText('SSE Disconnected')).toBeInTheDocument();
    expect(screen.getByText('Stream issue')).toBeInTheDocument();
    rerender(<ExecutionLogs {...input} reconnectCount={3} showEventLogs={false} />);
    expect(screen.getByText('Stream issue (3)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show execution logs' }));
    expect(input.onToggle).toHaveBeenCalledOnce();
    rerender(<ExecutionLogs {...input} sseConnected showStreamIssueChip={false} />);
    expect(screen.getByText('SSE Connected')).toBeInTheDocument();
    expect(screen.queryByText(/Stream issue/)).not.toBeInTheDocument();
  });

  it('tells the owner of the log when the user scrolls up', () => {
    const input = props();
    render(<ExecutionLogs {...input} />);
    const box = logBox();
    Object.defineProperties(box, { clientHeight: { value: 100 }, scrollHeight: { value: 1000 } });
    box.scrollTop = 200;
    fireEvent.scroll(box);
    expect(input.onFollowingChange).toHaveBeenLastCalledWith(false);
  });
});
