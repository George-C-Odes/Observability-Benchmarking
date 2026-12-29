import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';

vi.mock(
  '@/lib/clientLogger',
  async () => (await import('@/__tests__/_helpers/componentModuleMocks')).CLIENT_LOGGER_MODULE_MOCK,
);
vi.mock(
  '@/app/components/ui/InwardPulse',
  async () => (await import('@/__tests__/_helpers/componentModuleMocks')).INWARD_PULSE_MODULE_MOCK,
);
vi.mock(
  '@/app/hooks/useTimedPulse',
  async () => (await import('@/__tests__/_helpers/componentModuleMocks')).TIMED_PULSE_MODULE_MOCK,
);
vi.mock('@mui/material', async () => {
  const actual = await vi.importActual<typeof import('@mui/material')>('@mui/material');
  return {
    ...actual,
    Chip: ({
      label,
      onClick,
      disabled,
      children,
      'aria-pressed': ariaPressed,
    }: {
      label?: React.ReactNode;
      onClick?: () => void;
      disabled?: boolean;
      children?: React.ReactNode;
      'aria-pressed'?: boolean | 'mixed';
    }) => (
      <button type="button" onClick={onClick} disabled={disabled} aria-pressed={ariaPressed}>
        {label ?? children}
      </button>
    ),
    Fade: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    Tooltip: ({ children }: { children: React.ReactElement }) => children,
  };
});

import BenchmarkTargets from '@/app/components/BenchmarkTargets';

function countMatcher(expected: string) {
  return (_content: string, element: Element | null) => element?.textContent === expected;
}

async function waitForSelectedCount(expected: string) {
  await waitFor(() => {
    expect(screen.getByText(countMatcher(expected))).toBeInTheDocument();
  });
}

async function renderBenchmarkTargetsAndWaitForInitialLoad() {
  render(<BenchmarkTargets />);
  await waitForSelectedCount('2 / 33 selected');
}

type FetchState = {
  urls: string[];
  getStatus: number;
  postStatus: number;
  lastPostBody: unknown;
};

const fetchState: FetchState = {
  urls: [],
  getStatus: 200,
  postStatus: 200,
  lastPostBody: null,
};

function installFetchMock() {
  return vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url === '/api/benchmark-targets' && method === 'GET') {
        return fetchState.getStatus === 200
          ? new Response(JSON.stringify({ urls: fetchState.urls }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            })
          : new Response('load failed', { status: fetchState.getStatus });
      }

      if (url === '/api/benchmark-targets' && method === 'POST') {
        fetchState.lastPostBody = init?.body ? JSON.parse(String(init.body)) : null;
        return fetchState.postStatus === 200
          ? new Response(JSON.stringify({ ok: true }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            })
          : new Response('save failed', { status: fetchState.postStatus });
      }

      return new Response('not found', { status: 404 });
    });
}

describe('BenchmarkTargets', () => {
  it('exposes which targets and quick filters are selected', async () => {
    fetchState.urls = [];
    render(<BenchmarkTargets />);
    await waitForSelectedCount('0 / 33 selected');
    const pressed = (name: string) =>
      screen.getByRole('button', { name }).getAttribute('aria-pressed');
    expect([pressed('quarkus-jvm / virtual'), pressed('Quarkus')]).toEqual(['false', 'false']);
    fireEvent.click(screen.getByRole('button', { name: 'quarkus-jvm / virtual' }));
    expect([pressed('quarkus-jvm / virtual'), pressed('Quarkus')]).toEqual(['true', 'mixed']);
    fireEvent.click(screen.getByRole('button', { name: 'Quarkus' }));
    expect(pressed('Quarkus')).toBe('true');
    // These two are commands, not toggles.
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect([pressed('All'), pressed('None')]).toEqual([null, null]);
  });

  it('keeps the targets in place while reloading, but not editable', async () => {
    await renderBenchmarkTargetsAndWaitForInitialLoad();
    const reload = Promise.withResolvers<Response>();
    vi.spyOn(globalThis, 'fetch').mockReturnValueOnce(reload.promise);
    const button = screen.getByRole('button', { name: 'Reload' });
    button.focus();
    fireEvent.click(button);
    expect(button).toHaveFocus();
    expect(screen.getByText('go / virtual').closest('[inert]')).not.toBeNull();
    expect(screen.getByText('None').closest('[inert]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Saved' })).toBeDisabled();
    await act(async () => reload.resolve(Response.json({ urls: fetchState.urls })));
    expect(screen.getByText('go / virtual').closest('[inert]')).toBeNull();
  });

  it('toggles a group on and off and can remove an individual selection', async () => {
    fetchState.urls = [];
    render(<BenchmarkTargets />);
    await waitForSelectedCount('0 / 33 selected');
    fireEvent.click(screen.getByRole('button', { name: 'Quarkus' }));
    await waitForSelectedCount('6 / 33 selected');
    fireEvent.click(screen.getByRole('button', { name: 'Quarkus' }));
    await waitForSelectedCount('0 / 33 selected');
    fireEvent.click(screen.getByRole('button', { name: 'go / virtual' }));
    await waitForSelectedCount('1 / 33 selected');
    fireEvent.click(screen.getByRole('button', { name: 'go / virtual' }));
    await waitForSelectedCount('0 / 33 selected');
    expect(screen.getByRole('button', { name: 'Saved' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('reloads persisted targets after local selection changes', async () => {
    await renderBenchmarkTargetsAndWaitForInitialLoad();
    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    // Nothing is discarded before the user confirms it.
    await waitForSelectedCount('0 / 33 selected');
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Discard and reload' }));
    await waitForSelectedCount('2 / 33 selected');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Saved' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('bases each save on the version it last loaded or saved', async () => {
    const sent: unknown[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if (init?.method !== 'POST') return Response.json({ urls: fetchState.urls, version: 'v1' });
      sent.push((JSON.parse(String(init.body)) as { version?: string }).version);
      return Response.json({ success: true, version: 'v2' });
    });
    await renderBenchmarkTargetsAndWaitForInitialLoad();
    for (const group of ['None', 'All']) {
      fireEvent.click(screen.getByRole('button', { name: group }));
      fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
      expect(await screen.findByRole('button', { name: 'Saved' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
    }
    expect(sent).toEqual(['v1', 'v2']);
  });

  it('does not allow reloading while a save is running', async () => {
    await renderBenchmarkTargetsAndWaitForInitialLoad();
    const save = Promise.withResolvers<Response>();
    vi.spyOn(globalThis, 'fetch').mockReturnValueOnce(save.promise);
    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(screen.getByRole('button', { name: 'Reload' })).toBeDisabled();
    await act(async () => save.resolve(Response.json({ success: true, version: 'v2' })));
    expect(screen.getByRole('button', { name: 'Reload' })).toBeEnabled();
  });

  it('shows why the orchestrator refused to save', async () => {
    await renderBenchmarkTargetsAndWaitForInitialLoad();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ message: 'Invalid URL' }, { status: 400 }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(
      await screen.findByText('Failed to save benchmark targets: Invalid URL'),
    ).toBeInTheDocument();
  });

  it('shows a save error when the network rejects the request', async () => {
    await renderBenchmarkTargetsAndWaitForInitialLoad();
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('Failed to save benchmark targets')).toBeInTheDocument();
  });

  it.each([true, false])(
    'ignores a stale initial load after effect restart (success=%s)',
    async (success) => {
      let finish!: (response: Response) => void;
      let fail!: (error: Error) => void;
      vi.spyOn(globalThis, 'fetch').mockReturnValueOnce(
        new Promise((resolve, reject) => {
          finish = resolve;
          fail = reject;
        }),
      );
      render(
        <StrictMode>
          <BenchmarkTargets />
        </StrictMode>,
      );
      await waitForSelectedCount('2 / 33 selected');
      await act(async () => {
        if (success)
          finish(new Response(JSON.stringify({ urls: ['http://go:8080/hello/virtual'] })));
        else fail(new Error('offline'));
      });
      expect(screen.getByText(countMatcher('2 / 33 selected'))).toBeInTheDocument();
      expect(screen.queryByText('Failed to load benchmark targets')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Saved' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
    },
  );
  beforeEach(() => {
    vi.clearAllMocks();
    fetchState.urls = ['http://quarkus-jvm:8080/hello/platform', 'http://go:8080/hello/virtual'];
    fetchState.getStatus = 200;
    fetchState.postStatus = 200;
    fetchState.lastPostBody = null;
    installFetchMock();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it('loads targets, shows counts, and renders grouped sections', async () => {
    await renderBenchmarkTargetsAndWaitForInitialLoad();

    expect(screen.getByText('Benchmark Targets')).toBeInTheDocument();
    expect(screen.getByText(countMatcher('2 / 33 selected'))).toBeInTheDocument();
    expect(screen.getByText('Quick filters (toggle groups)')).toBeInTheDocument();
    const groups = screen.getAllByRole('heading', { level: 6 }).map((h) => h.textContent);
    expect(groups).toEqual(expect.arrayContaining(['Spring', 'Vert.x', 'Go', 'Django']));
    expect(screen.getAllByText('JVM').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Native').length).toBeGreaterThan(0);
  });

  it('applies All and None quick filters', async () => {
    await renderBenchmarkTargetsAndWaitForInitialLoad();

    const saveButton = screen.getByRole('button', { name: /^(Saved|Save Changes)$/ });

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    await waitForSelectedCount('33 / 33 selected');
    await waitFor(() => {
      expect(saveButton).not.toHaveAttribute('aria-disabled');
    });

    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    await waitForSelectedCount('0 / 33 selected');
  }, 20000);

  it('saves selected targets in canonical endpoint order', async () => {
    fetchState.urls = [];
    render(<BenchmarkTargets />);

    await screen.findByText(countMatcher('0 / 33 selected'));

    fireEvent.click(screen.getByRole('button', { name: 'quarkus-jvm / virtual' }));
    fireEvent.click(screen.getByRole('button', { name: 'spring-jvm-tomcat-platform / platform' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(await screen.findByText('Saved 2 benchmark target(s)')).toBeInTheDocument();
    expect(fetchState.lastPostBody).toEqual({
      urls: [
        'http://spring-jvm-tomcat-platform:8080/hello/platform',
        'http://quarkus-jvm:8080/hello/virtual',
      ],
    });
    expect(screen.getByRole('button', { name: 'Saved' })).toHaveAttribute('aria-disabled', 'true');
  }, 20000);

  describe('targets that are not in the built-in list', () => {
    const go = 'http://go:8080/hello/virtual';
    // Same host and endpoint name as a built-in target, so only the full URL tells them apart.
    const otherPort = 'http://go:9090/hello/virtual';
    const custom = 'https://my-service:8443/api/bench?size=1';
    const save = async (count: number) => {
      fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
      await screen.findByText(`Saved ${count} benchmark target(s)`);
      return (fetchState.lastPostBody as { urls: string[] }).urls;
    };

    beforeEach(async () => {
      fetchState.urls = [custom, go, otherPort];
      render(<BenchmarkTargets />);
      await waitForSelectedCount('3 / 35 selected');
    });

    it('are kept when something else changes', async () => {
      fireEvent.click(screen.getByRole('button', { name: 'quarkus-jvm / virtual' }));
      expect(await save(4)).toEqual([
        'http://quarkus-jvm:8080/hello/virtual',
        go,
        custom,
        otherPort,
      ]);
    });

    it('can be removed one by one and restored after saving', async () => {
      fireEvent.click(screen.getByRole('button', { name: custom }));
      expect(await save(2)).toEqual([go, otherPort]);
      fireEvent.click(screen.getByRole('button', { name: custom }));
      expect(await save(3)).toEqual([go, custom, otherPort]);
    });

    it('follow All and None but not the framework filters', async () => {
      for (const name of ['Java', 'Virtual']) {
        fireEvent.click(screen.getByRole('button', { name }));
        fireEvent.click(screen.getByRole('button', { name }));
      }
      // Toggling Virtual off also clears the built-in Go target.
      expect(await save(2)).toEqual([custom, otherPort]);
      fireEvent.click(screen.getByRole('button', { name: 'None' }));
      expect(await save(0)).toEqual([]);
      fireEvent.click(screen.getByRole('button', { name: 'All' }));
      const all = await save(35);
      expect(all).toEqual(expect.arrayContaining([custom, otherPort]));
    });
  });

  it('shows no custom group when every target is built in', async () => {
    await renderBenchmarkTargetsAndWaitForInitialLoad();
    expect(screen.queryByText('custom')).not.toBeInTheDocument();
  });

  it('does not allow saving over targets that never loaded', async () => {
    fetchState.getStatus = 500;
    render(<BenchmarkTargets />);
    await screen.findByText('Failed to load benchmark targets');
    fireEvent.click(screen.getByRole('button', { name: 'go / virtual' }));
    expect(screen.getByRole('button', { name: 'Save Changes' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );

    fetchState.getStatus = 200;
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await waitForSelectedCount('2 / 33 selected');
    fireEvent.click(screen.getByRole('button', { name: 'go / virtual' }));
    expect(screen.getByRole('button', { name: 'Save Changes' })).not.toHaveAttribute(
      'aria-disabled',
    );
  });

  it('shows an error when reloading or saving fails', async () => {
    await renderBenchmarkTargetsAndWaitForInitialLoad();

    fetchState.getStatus = 500;
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(await screen.findByText('Failed to load benchmark targets')).toBeInTheDocument();

    fetchState.getStatus = 200;
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    fetchState.postStatus = 500;
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      expect(screen.getByText('Failed to save benchmark targets')).toBeInTheDocument();
    });
  }, 10000);
});
