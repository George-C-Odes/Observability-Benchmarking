import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

import { useJobRunner } from '@/app/hooks/useJobRunner';
import {
  MockEventSource,
  installMockGlobals,
  restoreMockGlobals,
} from '@/__tests__/_helpers/useJobRunner.test-helpers';

type OrchestratorEvent = Record<string, unknown> & { type: string };

/** The job's events so far, as the orchestrator buffers them. */
let published: OrchestratorEvent[];

const sources = () => MockEventSource.instances;

/** Sends what the orchestrator would: every event newer than the ID in the stream's URL. */
function replay(source: MockEventSource): void {
  const after = Number(new URL(source.url, 'http://x').searchParams.get('lastEventId') ?? 0);
  source.emitOpen();
  published.forEach((event, index) => {
    if (index + 1 > after) source.emitMessage(JSON.stringify(event), String(index + 1));
  });
}

function publish(...events: OrchestratorEvent[]): void {
  for (const event of events) {
    published.push(event);
    sources().at(-1)!.emitMessage(JSON.stringify(event), String(published.length));
  }
}

const log = (message: string) => ({ type: 'log', message });
const jobLines = (lines: string[]) => lines.filter((line) => !line.startsWith('[client]'));

beforeEach(() => {
  installMockGlobals();
  vi.useFakeTimers();
  published = [{ type: 'status', message: 'QUEUED' }];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
    String(input).endsWith('/submit') ? Response.json({ jobId: 'job-1' }) : Response.json({}),
  );
});

afterEach(() => {
  restoreMockGlobals();
});

async function startJob() {
  const view = renderHook(() => useJobRunner());
  await act(async () => {
    await view.result.current.runCommand('echo', 'Echo');
  });
  act(() => replay(sources()[0]));
  return view;
}

describe('resuming the job log', () => {
  it('adds only the missed lines after the connection drops', async () => {
    const { result } = await startJob();
    act(() => publish(log('one'), log('two')));

    for (const missed of ['three', 'four']) {
      await act(async () => {
        sources().at(-1)!.emitError();
        await vi.advanceTimersByTimeAsync(3000);
      });
      published.push(log(missed));
      act(() => replay(sources().at(-1)!));
    }

    expect(sources()).toHaveLength(3);
    expect(jobLines(result.current.eventLogs)).toEqual([
      '[status] QUEUED',
      'one',
      'two',
      'three',
      'four',
    ]);
  });

  it('adds only the missed lines after the page is reloaded', async () => {
    const { unmount } = await startJob();
    act(() => publish(log('one'), log('two')));
    unmount();
    published.push(log('three'));

    const { result } = renderHook(() => useJobRunner());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    act(() => replay(sources().at(-1)!));
    expect(jobLines(result.current.eventLogs)).toEqual(['[status] QUEUED', 'one', 'two', 'three']);
  });

  it('does not bring back text that was cleared', async () => {
    const { result, unmount } = await startJob();
    act(() => publish(log('one')));
    act(() => result.current.clearEventLogs());
    unmount();

    const reloaded = renderHook(() => useJobRunner());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    act(() => {
      replay(sources().at(-1)!);
      publish(log('two'));
    });
    expect(jobLines(reloaded.result.current.eventLogs)).toEqual(['two']);
  });

  it('starts the next job from its first event', async () => {
    const { result } = await startJob();
    act(() => publish(log('one'), { type: 'terminalSummary', jobStatus: 'SUCCEEDED' }));
    published = [
      { type: 'status', message: 'QUEUED' },
      { type: 'log', message: 'next' },
    ];
    await act(async () => {
      await result.current.runCommand('echo', 'Next');
    });
    act(() => replay(sources().at(-1)!));
    expect(sources().at(-1)!.url).not.toContain('lastEventId');
    expect(jobLines(result.current.eventLogs)).toEqual(['[status] QUEUED', 'next']);
  });
});

describe('saving the running job', () => {
  const STORAGE_KEY = 'scriptRunner.activeJob.v2';
  const saved = () => JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');
  const setVisibility = (state: DocumentVisibilityState) => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
    document.dispatchEvent(new Event('visibilitychange'));
  };

  it('saves at most once a second while output streams, and always the newest line', async () => {
    await startJob();
    const setItem = vi.spyOn(sessionStorage, 'setItem');
    for (let i = 1; i <= 100; i++) {
      act(() => publish(log(`line ${i}`)));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
    }
    // 100 lines over 5 seconds.
    expect(setItem.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(setItem.mock.calls.length).toBeLessThanOrEqual(6);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(saved().eventLogsTail.at(-1)).toBe('line 100');
    expect(saved().lastEventId).toBe('101');

    setItem.mockClear();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(setItem).not.toHaveBeenCalled();
  });

  it.each([
    ['the page is closed or reloaded', () => window.dispatchEvent(new Event('pagehide'))],
    ['the page is hidden', () => setVisibility('hidden')],
  ])('saves right away when %s', async (_when, leave) => {
    await startJob();
    act(() => publish(log('last')));
    act(() => void leave());
    expect(saved()).toMatchObject({ jobId: 'job-1', lastEventId: '2' });
    expect(saved().eventLogsTail.at(-1)).toBe('last');
  });

  it('saves right away when unmounted, and stops listening', async () => {
    const { unmount } = await startJob();
    act(() => publish(log('last')));
    unmount();
    expect(saved().eventLogsTail.at(-1)).toBe('last');
    expect(vi.getTimerCount()).toBe(0);

    sessionStorage.setItem(STORAGE_KEY, '"other runner"');
    window.dispatchEvent(new Event('pagehide'));
    setVisibility('hidden');
    expect(saved()).toBe('other runner');
  });

  it('does not save a job again after it was reset', async () => {
    const { result, unmount } = await startJob();
    act(() => publish(log('one')));
    act(() => result.current.reset());
    expect(saved()).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    window.dispatchEvent(new Event('pagehide'));
    unmount();
    expect(saved()).toBeNull();
  });
});
