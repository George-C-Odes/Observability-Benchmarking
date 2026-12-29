import React from 'react';
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('@mui/material', async () => {
  const actual = await vi.importActual<typeof import('@mui/material')>('@mui/material');

  type MockTooltipProps = {
    children: React.ReactNode;
    title: React.ReactNode;
  };

  type MockChipProps = {
    label?: React.ReactNode;
    icon?: React.ReactNode;
    children?: React.ReactNode;
    [key: string]: unknown;
  };

  function MockTooltip({ children, title }: MockTooltipProps) {
    const [open, setOpen] = React.useState(false);

    if (!React.isValidElement(children)) {
      return open ? (
        <>
          {children}
          <div>{title}</div>
        </>
      ) : (
        <>{children}</>
      );
    }

    const child = children as React.ReactElement<{
      onMouseEnter?: (event: React.MouseEvent) => void;
      onMouseLeave?: (event: React.MouseEvent) => void;
      onFocus?: (event: React.FocusEvent) => void;
      onBlur?: (event: React.FocusEvent) => void;
    }>;

    return (
      <>
        {React.cloneElement(child, {
          onMouseEnter: (event: React.MouseEvent) => {
            child.props.onMouseEnter?.(event);
            setOpen(true);
          },
          onMouseLeave: (event: React.MouseEvent) => {
            child.props.onMouseLeave?.(event);
            setOpen(false);
          },
          onFocus: (event: React.FocusEvent) => {
            child.props.onFocus?.(event);
            setOpen(true);
          },
          onBlur: (event: React.FocusEvent) => {
            child.props.onBlur?.(event);
            setOpen(false);
          },
        })}
        {open ? <div>{title}</div> : null}
      </>
    );
  }

  function MockChip({ label, icon, children, ...props }: MockChipProps) {
    const domProps = { ...props };
    delete domProps.color;
    delete domProps.size;
    delete domProps.variant;
    delete domProps.sx;

    return (
      <div {...domProps}>
        {icon}
        {label ?? children}
      </div>
    );
  }

  return {
    ...actual,
    Chip: MockChip,
    Tooltip: MockTooltip,
  };
});

// ServiceHealth calls fetchJson at module scope.
vi.mock('@/lib/fetchJson', () => {
  return {
    fetchJson: vi.fn(),
  };
});

const useServiceActionsConfigMock = vi.hoisted(() => vi.fn());
const useTimedPulseMock = vi.hoisted(() => vi.fn(() => false));

vi.mock('@/app/hooks/useRuntimeConfig', () => ({
  useServiceActionsConfig: useServiceActionsConfigMock,
}));

vi.mock('@/app/hooks/useTimedPulse', () => ({
  useTimedPulse: useTimedPulseMock,
}));

import { fetchJson } from '@/lib/fetchJson';
import ServiceHealth from '@/app/components/ServiceHealth';

type MockService = {
  name: string;
  status: 'up' | 'down' | 'pending' | 'UP' | 'DOWN' | 'PENDING';
  baseUrl?: string;
  error?: string;
  body?: unknown;
};

/** Default enabled-flags for service actions (OBS core on, everything else off). */
const SERVICE_ACTIONS_ENABLED_DEFAULT: Record<string, boolean> = {
  alloy: true,
  grafana: true,
  loki: true,
  mimir: true,
  pyroscope: true,
  tempo: true,

  // everything else off by default; tests can opt-in via overrides
  'spring-jvm-tomcat-platform': false,
  'spring-jvm-tomcat-virtual': false,
  'spring-jvm-netty': false,
  'spring-native-tomcat-platform': false,
  'spring-native-tomcat-virtual': false,
  'spring-native-netty': false,
  'quarkus-jvm': false,
  'quarkus-native': false,
  go: false,
  'nextjs-dash': false,
  orchestrator: false,
  wrk2: false,
};

function mockHealthResponse(
  services: MockService[],
  opts?: { serviceActionsEnabled?: Record<string, boolean> },
) {
  setServiceActionsConfig(opts?.serviceActionsEnabled);

  vi.mocked(fetchJson).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('/api/health')) {
      return { services };
    }

    if (url === '/api/docker/control') {
      // Sanity: ensure caller sends JSON.
      expect(init?.method).toBe('POST');
      const parsed = JSON.parse(String(init?.body || '{}')) as {
        service?: string;
        action?: 'start' | 'stop' | 'restart' | 'recreate' | 'delete';
      };
      expect(typeof parsed.service).toBe('string');
      expect(['start', 'stop', 'restart', 'recreate', 'delete']).toContain(parsed.action);

      // Keep the UI stable for multi-action tests: we don't want the optimistic PENDING state
      // to hide buttons mid-test. Real status will only change after a refresh anyway.
      return { success: true, jobId: 'job-1', command: 'mock', status: 'up' };
    }

    throw new Error(`Unexpected fetchJson call: ${url}`);
  });
}

function setServiceActionsConfig(overrides?: Record<string, boolean>) {
  useServiceActionsConfigMock.mockReturnValue({
    enabled: { ...SERVICE_ACTIONS_ENABLED_DEFAULT, ...overrides },
  });
}

async function renderServiceHealth() {
  render(<ServiceHealth />);
  await screen.findByTestId('overview-total');
}

/** The bodies of the service actions sent so far. */
function postedActions() {
  return vi
    .mocked(fetchJson)
    .mock.calls.filter(([url]) => url === '/api/docker/control')
    .map(([, init]) => JSON.parse(String(init?.body)) as unknown);
}

function getServiceCard(name: string) {
  const card = screen.getByText(name).closest('.MuiCard-root');
  expect(card).toBeTruthy();
  return card as HTMLElement;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    'setInterval',
    vi.fn(() => 0),
  );
  vi.stubGlobal('clearInterval', vi.fn());
  setServiceActionsConfig();

  vi.mocked(fetchJson).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);

    if (url === '/api/docker/control') {
      expect(init?.method).toBe('POST');
      return { success: true, jobId: 'job-1', command: 'mock', status: 'up' };
    }

    return { services: [] };
  });
});

describe('ServiceHealth', () => {
  it('deletes a service only after confirmation, with the focus on Cancel', async () => {
    mockHealthResponse([
      { name: 'grafana', status: 'up' },
      { name: 'loki', status: 'up' },
    ]);
    await renderServiceHealth();
    const deleteButton = screen.getByRole('button', { name: 'Delete grafana' });
    deleteButton.focus();
    fireEvent.click(deleteButton);

    const dialog = screen.getByRole('alertdialog', { name: 'Delete grafana?' });
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    expect(cancel).toHaveFocus();
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(deleteButton).toHaveFocus();
    expect(postedActions()).toEqual([]);

    fireEvent.click(deleteButton);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(postedActions()).toEqual([{ service: 'grafana', action: 'delete' }]);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    // The Delete button is gone while the action runs.
    expect(screen.getByRole('article', { name: 'grafana' })).toHaveFocus();
  });

  it.each([
    ['Cancel', 0],
    ['Delete', 1],
  ])('ignores Delete while the dialog closes after %s', async (first, sent) => {
    mockHealthResponse([{ name: 'grafana', status: 'up' }]);
    await renderServiceHealth();
    fireEvent.click(screen.getByRole('button', { name: 'Delete grafana' }));
    const dialog = within(screen.getByRole('alertdialog'));
    const confirm = dialog.getByRole('button', { name: 'Delete' });
    fireEvent.click(dialog.getByRole('button', { name: first }));
    expect(confirm).toBeInTheDocument();
    fireEvent.click(confirm);
    expect(postedActions()).toHaveLength(sent);
    await waitFor(() => expect(confirm).not.toBeInTheDocument());
  });

  it('runs actions that can be undone without asking', async () => {
    mockHealthResponse([{ name: 'grafana', status: 'up' }]);
    await renderServiceHealth();
    fireEvent.click(screen.getByRole('button', { name: 'Stop grafana' }));
    expect(postedActions()).toEqual([{ service: 'grafana', action: 'stop' }]);
    expect(screen.getByRole('article', { name: 'grafana' })).toHaveFocus();
    await screen.findByText(/Submitted stop for grafana/);
  });

  it('keeps the focus on the Refresh button of a card, and ignores clicks meanwhile', async () => {
    const grafana: MockService = { name: 'grafana', status: 'up' };
    mockHealthResponse([grafana]);
    await renderServiceHealth();
    const next = Promise.withResolvers<{ services: MockService[] }>();
    vi.mocked(fetchJson).mockClear().mockReturnValue(next.promise);
    const refresh = screen.getByRole('button', { name: 'Refresh grafana' });
    refresh.focus();
    fireEvent.click(refresh);
    fireEvent.click(refresh);
    expect(fetchJson).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveAttribute('aria-disabled', 'true');
    expect(refresh).toBeEnabled();
    expect(refresh).toHaveFocus();

    await act(async () => next.resolve({ services: [grafana] }));
    expect(refresh).not.toHaveAttribute('aria-disabled');
    fireEvent.click(refresh);
    expect(fetchJson).toHaveBeenCalledTimes(2);
  });

  it('keeps the cards and the focus in place during Refresh All', async () => {
    mockHealthResponse([{ name: 'grafana', status: 'up' }]);
    await renderServiceHealth();
    const card = getServiceCard('grafana');
    const next = Promise.withResolvers<{ services: MockService[] }>();
    vi.mocked(fetchJson).mockClear().mockReturnValue(next.promise);
    const refreshAll = screen.getByRole('button', { name: 'Refresh All' });
    refreshAll.focus();
    fireEvent.click(refreshAll);
    fireEvent.click(refreshAll);
    expect(fetchJson).toHaveBeenCalledTimes(1);
    expect(getServiceCard('grafana')).toBe(card);
    expect(refreshAll).toHaveFocus();
    expect(refreshAll).toBeEnabled();

    await act(async () => next.resolve({ services: [{ name: 'grafana', status: 'down' }] }));
    expect(within(card).getByText('DOWN')).toBeInTheDocument();
    fireEvent.click(refreshAll);
    expect(fetchJson).toHaveBeenCalledTimes(2);
  });

  it('recovers a failed optimistic action by refreshing only the affected service', async () => {
    vi.mocked(fetchJson)
      .mockResolvedValueOnce({
        services: [
          { name: 'grafana', status: 'up' },
          { name: 'loki', status: 'up' },
        ],
      })
      .mockRejectedValueOnce(
        Object.assign(new Error('Request failed (400)'), {
          bodyText: JSON.stringify({ error: 'orchestrator_rejected', message: 'Not allowed' }),
        }),
      )
      .mockResolvedValueOnce({ services: [{ name: 'grafana', status: 'down', error: 'offline' }] });
    await renderServiceHealth();
    fireEvent.click(within(getServiceCard('grafana')).getByLabelText('Stop grafana'));
    expect(
      await screen.findByText('Failed to submit stop for grafana: Not allowed'),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(within(getServiceCard('grafana')).getByText('DOWN')).toBeInTheDocument(),
    );
    expect(within(getServiceCard('loki')).getByText('UP')).toBeInTheDocument();
    expect(fetchJson).toHaveBeenLastCalledWith('/api/health?service=grafana', {
      redirect: 'error',
    });
    expect(screen.getByTestId('overview-down')).toHaveTextContent('1');
    expect(within(getServiceCard('grafana')).getByLabelText('Refresh grafana')).not.toHaveAttribute(
      'aria-disabled',
    );
  });

  it('retains service data after an empty or failed individual refresh', async () => {
    vi.mocked(fetchJson)
      .mockResolvedValueOnce({ services: [{ name: 'grafana', status: 'UP' }] })
      .mockResolvedValueOnce({ services: [] })
      .mockRejectedValueOnce(new Error('offline'));
    await renderServiceHealth();
    const refresh = within(getServiceCard('grafana')).getByLabelText('Refresh grafana');
    for (let i = 0; i < 2; i++) {
      await act(async () => {
        fireEvent.click(refresh);
      });
      expect(refresh).not.toHaveAttribute('aria-disabled');
      expect(within(getServiceCard('grafana')).getByText('UP')).toBeInTheDocument();
    }
    expect(fetchJson).toHaveBeenCalledTimes(3);
  });

  it('says when a card could not be refreshed, until a refresh works', async () => {
    let grafana: () => Promise<{ services: MockService[] }>;
    const works = async () => ({ services: [{ name: 'grafana', status: 'up' as const }] });
    const warning = 'Failed to refresh grafana. The status shown may be out of date.';
    vi.mocked(fetchJson).mockImplementation(async (url) => {
      const loki = { name: 'loki', status: 'up' };
      if (url === '/api/health') return { services: [...(await works()).services, loki] };
      return url === '/api/health?service=loki' ? { services: [loki] } : grafana();
    });
    await renderServiceHealth();
    const refresh = (name: string) =>
      act(async () => {
        fireEvent.click(screen.getByRole('button', { name: `Refresh ${name}` }));
      });
    const noAnswer = async () => ({ services: [] });
    const fails = () => Promise.reject(new Error('down'));
    for (const failure of [noAnswer, fails]) {
      grafana = failure;
      await refresh('grafana');
      expect(screen.getByRole('alert')).toHaveTextContent(warning);
      await refresh('loki');
      expect(screen.getByRole('alert')).toHaveTextContent(warning);
      grafana = works;
      await refresh('grafana');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    }
  });

  it('keeps the reason of a failed action when the refresh after it fails too', async () => {
    mockHealthResponse([{ name: 'grafana', status: 'up' }]);
    await renderServiceHealth();
    vi.mocked(fetchJson).mockRejectedValue(new Error('down'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stop grafana' }));
    });
    expect(fetchJson).toHaveBeenLastCalledWith('/api/health?service=grafana', expect.anything());
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to submit stop for grafana');
  });

  it('reports initial health failure and recovers on Refresh All', async () => {
    vi.mocked(fetchJson)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ services: [{ name: 'loki', status: 'DOWN' }] });
    render(<ServiceHealth />);
    expect(
      await screen.findByText('Failed to check service health (dashboard backend unreachable)'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh All' }));
    expect(await screen.findByText('loki')).toBeInTheDocument();
    expect(screen.queryByText(/dashboard backend unreachable/)).not.toBeInTheDocument();
    expect(screen.getByTestId('overview-down')).toHaveTextContent('1');
  });

  it('does not re-render the service cards when the last-updated clock ticks', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      mockHealthResponse([{ name: 'loki', status: 'up' }]);
      render(<ServiceHealth />);
      // Not findBy: it can return before the effect that starts the clock has run.
      await act(async () => {});
      expect(screen.getByText('loki')).toBeInTheDocument();
      const ticks = vi.mocked(setInterval).mock.calls.map(([tick]) => tick as () => void);
      // ServiceHealth calls this hook once per render.
      const renders = useServiceActionsConfigMock.mock.calls.length;
      act(() => {
        vi.setSystemTime(Date.now() + 120_000);
        ticks.forEach((tick) => tick());
      });
      expect(screen.getByTestId('overview-last-updated')).toHaveTextContent('2m ago');
      expect(useServiceActionsConfigMock).toHaveBeenCalledTimes(renders);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ages the last-updated label and releases its interval on unmount', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      mockHealthResponse([]);
      const view = render(<ServiceHealth />);
      await act(async () => {});
      const tick = vi.mocked(setInterval).mock.calls[0][0] as () => void;
      expect(screen.getByTestId('overview-last-updated')).toHaveTextContent('Just now');
      for (const [elapsed, label] of [
        [6_000, '6s ago'],
        [120_000, '2m ago'],
        [7_200_000, '2h ago'],
      ] as const) {
        act(() => {
          vi.setSystemTime(Date.parse('2026-01-01T00:00:00Z') + elapsed);
          tick();
        });
        expect(screen.getByTestId('overview-last-updated')).toHaveTextContent(label);
      }
      view.unmount();
      expect(clearInterval).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  it('shows overview counters (UP/DOWN/PENDING/TOTAL)', async () => {
    mockHealthResponse([
      { name: 'grafana', status: 'up', baseUrl: 'http://grafana:3000' },
      { name: 'loki', status: 'down', baseUrl: 'http://loki:3100' },
      { name: 'tempo', status: 'pending', baseUrl: 'http://tempo:3200' },
    ]);

    await renderServiceHealth();

    expect(screen.getByTestId('overview-last-updated')).not.toHaveTextContent('—');

    expect(screen.getByTestId('overview-up')).toHaveTextContent('UP');
    expect(screen.getByTestId('overview-up')).toHaveTextContent('1');
    expect(screen.getByTestId('overview-down')).toHaveTextContent('DOWN');
    expect(screen.getByTestId('overview-down')).toHaveTextContent('1');
    expect(screen.getByTestId('overview-pending')).toHaveTextContent('PENDING');
    expect(screen.getByTestId('overview-pending')).toHaveTextContent('1');
    expect(screen.getByTestId('overview-total')).toHaveTextContent('TOTAL');
    expect(screen.getByTestId('overview-total')).toHaveTextContent('3');
  });

  it('updates overview counters after Refresh All', async () => {
    const first: MockService[] = [
      { name: 'grafana', status: 'down', baseUrl: 'http://grafana:3000' },
      { name: 'loki', status: 'down', baseUrl: 'http://loki:3100' },
    ];
    const second: MockService[] = [
      { name: 'grafana', status: 'up', baseUrl: 'http://grafana:3000' },
      { name: 'loki', status: 'down', baseUrl: 'http://loki:3100' },
    ];

    let healthCalls = 0;

    vi.mocked(fetchJson).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/health')) {
        healthCalls += 1;
        return { services: healthCalls === 1 ? first : second };
      }
      if (url === '/api/docker/control') {
        return { success: true, jobId: 'job-1', command: 'mock', status: 'up' };
      }
      throw new Error(`Unexpected fetchJson call: ${url}`);
    });

    await renderServiceHealth();

    const initialUpdated = screen.getByTestId('overview-last-updated').textContent;
    expect(initialUpdated).toBeTruthy();
    expect(screen.getByTestId('overview-last-updated')).not.toHaveTextContent('—');

    expect(screen.getByTestId('overview-up')).toHaveTextContent('UP');
    expect(screen.getByTestId('overview-up')).toHaveTextContent('0');
    expect(screen.getByTestId('overview-down')).toHaveTextContent('DOWN');
    expect(screen.getByTestId('overview-down')).toHaveTextContent('2');
    expect(screen.getByTestId('overview-total')).toHaveTextContent('TOTAL');
    expect(screen.getByTestId('overview-total')).toHaveTextContent('2');

    fireEvent.click(screen.getByRole('button', { name: 'Refresh All' }));

    await waitFor(() => expect(screen.getByTestId('overview-up')).toHaveTextContent('1'));
    expect(screen.getByTestId('overview-down')).toHaveTextContent('1');
    expect(screen.getByTestId('overview-total')).toHaveTextContent('2');

    expect(screen.getByTestId('overview-last-updated')).not.toHaveTextContent('—');
  });

  it('updates overview counters after an optimistic action sets a card to PENDING', async () => {
    mockHealthResponse(
      [
        { name: 'wrk2', status: 'down', baseUrl: 'http://wrk2:3000' },
        { name: 'grafana', status: 'up', baseUrl: 'http://grafana:3000' },
      ],
      { serviceActionsEnabled: { wrk2: true } },
    );

    await renderServiceHealth();

    expect(screen.getByText('wrk2')).toBeInTheDocument();
    expect(screen.getByTestId('overview-pending')).toHaveTextContent('PENDING');
    expect(screen.getByTestId('overview-pending')).toHaveTextContent('0');
    expect(screen.getByTestId('overview-down')).toHaveTextContent('DOWN');
    expect(screen.getByTestId('overview-down')).toHaveTextContent('1');

    const wrk2Card = getServiceCard('wrk2');

    const startBtn = within(wrk2Card).getByLabelText('Start wrk2');
    expect(startBtn).not.toBeDisabled();
    fireEvent.click(startBtn);

    expect(await within(wrk2Card).findByText('PENDING')).toBeInTheDocument();
    expect(screen.getByTestId('overview-pending')).toHaveTextContent('1');
    expect(screen.getByTestId('overview-down')).toHaveTextContent('0');
  });

  it('shows profile-prefixed command in Delete tooltip for quarkus services', async () => {
    mockHealthResponse(
      [{ name: 'quarkus-jvm', status: 'up', baseUrl: 'http://quarkus-jvm:8080' }],
      {
        serviceActionsEnabled: { 'quarkus-jvm': true },
      },
    );

    await renderServiceHealth();

    expect(screen.getByText('quarkus-jvm')).toBeInTheDocument();
    const card = getServiceCard('quarkus-jvm');

    const deleteBtn = within(card).getByLabelText('Delete quarkus-jvm');
    expect(deleteBtn).not.toBeDisabled();
    fireEvent.mouseEnter(deleteBtn.closest('span') ?? deleteBtn);

    expect(
      await screen.findByText(
        'docker compose --profile=OBS --profile=SERVICES rm -f -s quarkus-jvm',
      ),
    ).toBeInTheDocument();
  });

  it('shows profile-prefixed command in Delete tooltip for go services', async () => {
    mockHealthResponse([{ name: 'go', status: 'up', baseUrl: 'http://go:8080' }], {
      serviceActionsEnabled: { go: true },
    });

    await renderServiceHealth();

    expect(screen.getByText('go')).toBeInTheDocument();
    const card = getServiceCard('go');

    const deleteBtn = within(card).getByLabelText('Delete go');
    expect(deleteBtn).not.toBeDisabled();
    fireEvent.mouseEnter(deleteBtn.closest('span') ?? deleteBtn);

    expect(
      await screen.findByText('docker compose --profile=OBS --profile=SERVICES rm -f -s go'),
    ).toBeInTheDocument();
  });

  it('renders utils cards in alphabetical order (nextjs-dash to the left of orchestrator)', async () => {
    mockHealthResponse([
      { name: 'orchestrator', status: 'up', baseUrl: 'http://orchestrator:3000' },
      { name: 'wrk2', status: 'down', baseUrl: 'http://wrk2:3000' },
      { name: 'nextjs-dash', status: 'up', baseUrl: 'http://nextjs-dash:3001' },
    ]);

    const { container } = render(<ServiceHealth />);
    await screen.findByText('Utils');

    const utilsHeader = screen.getByText('Utils');
    const utilsGrid = utilsHeader.nextElementSibling as HTMLElement;
    expect(utilsGrid).toBeTruthy();

    const cards = Array.from(utilsGrid.querySelectorAll('.MuiCard-root')) as HTMLElement[];
    expect(cards).toHaveLength(3);

    const titles = cards.map((card) => {
      const titleNode = card.querySelector('.MuiCardContent-root .MuiTypography-root');
      return titleNode?.textContent;
    });

    expect(titles).toEqual(['nextjs-dash', 'orchestrator', 'wrk2']);

    expect(container).toBeTruthy();
  });

  it('submits Start and marks service as PENDING', async () => {
    mockHealthResponse([{ name: 'wrk2', status: 'down', baseUrl: 'http://wrk2:3000' }], {
      serviceActionsEnabled: { wrk2: true },
    });

    await renderServiceHealth();

    expect(screen.getByText('wrk2')).toBeInTheDocument();

    const wrk2Card = getServiceCard('wrk2');

    const startButton = within(wrk2Card).getByLabelText('Start wrk2');
    expect(startButton).not.toBeDisabled();
    fireEvent.click(startButton);

    expect(fetchJson).toHaveBeenCalledWith(
      '/api/docker/control',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ service: 'wrk2', action: 'start' }),
      }),
    );

    expect(await within(wrk2Card).findByText('PENDING')).toBeInTheDocument();
  });

  it('submits Restart, Stop and Delete via /api/docker/control with correct intent', async () => {
    const actions: Array<{ label: 'Restart' | 'Stop' | 'Delete'; expectedBody: string }> = [
      {
        label: 'Restart',
        expectedBody: JSON.stringify({ service: 'orchestrator', action: 'restart' }),
      },
      { label: 'Stop', expectedBody: JSON.stringify({ service: 'orchestrator', action: 'stop' }) },
      {
        label: 'Delete',
        expectedBody: JSON.stringify({ service: 'orchestrator', action: 'delete' }),
      },
    ];

    for (const a of actions) {
      vi.mocked(fetchJson).mockClear();
      mockHealthResponse(
        [{ name: 'orchestrator', status: 'up', baseUrl: 'http://orchestrator:3000' }],
        {
          serviceActionsEnabled: { orchestrator: true },
        },
      );

      const { unmount } = render(<ServiceHealth />);

      expect(await screen.findByText('orchestrator')).toBeInTheDocument();

      const orchCard = getServiceCard('orchestrator');

      const btn = within(orchCard).getByLabelText(`${a.label} orchestrator`);
      expect(btn).not.toBeDisabled();
      fireEvent.click(btn);
      if (a.label !== 'Restart') {
        // The dashboard could not undo these, so it asks first.
        expect(postedActions()).toEqual([]);
        const dialog = screen.getByRole('alertdialog', { name: `${a.label} orchestrator?` });
        expect(dialog).toHaveAccessibleDescription(/can't start it again/);
        fireEvent.click(within(dialog).getByRole('button', { name: a.label }));
      }

      expect(fetchJson).toHaveBeenCalledWith(
        '/api/docker/control',
        expect.objectContaining({
          method: 'POST',
          body: a.expectedBody,
        }),
      );

      unmount();
    }
  });

  it('shows the error of a service, and the response body on request', async () => {
    mockHealthResponse([
      {
        name: 'loki',
        status: 'down',
        baseUrl: 'http://loki:3100',
        error: 'connection refused',
        body: { ok: false, details: 'boom' },
      },
    ]);

    await renderServiceHealth();

    expect(screen.getByText('connection refused')).toBeInTheDocument();

    const body = screen.getByText(/"details"/);
    expect(body).not.toBeVisible();
    fireEvent.click(screen.getByText('Response body'));
    expect(body).toBeVisible();
  });

  it('disables the actions and says so when they are turned off for a service', async () => {
    mockHealthResponse([{ name: 'go', status: 'up', baseUrl: 'http://go:8080' }], {
      serviceActionsEnabled: { go: false },
    });

    await renderServiceHealth();

    expect(screen.getByText('go')).toBeInTheDocument();

    const goCard = getServiceCard('go');

    expect(within(goCard).getByLabelText('Refresh go')).not.toHaveAttribute('aria-disabled');

    expect(within(goCard).getByLabelText('Stop go')).toBeDisabled();
    expect(within(goCard).getByLabelText('Restart go')).toBeDisabled();
    expect(within(goCard).getByLabelText('Delete go')).toBeDisabled();

    expect(
      within(goCard).getByText('Actions are turned off for this service.'),
    ).toBeInTheDocument();
  });

  it('renders Base URL as plain text (not a link)', async () => {
    mockHealthResponse([{ name: 'grafana', status: 'up', baseUrl: 'http://grafana:3000' }]);

    await renderServiceHealth();

    expect(screen.getByText('grafana')).toBeInTheDocument();

    expect(screen.getByText('http://grafana:3000')).toBeInTheDocument();

    expect(screen.queryByRole('link', { name: 'http://grafana:3000' })).not.toBeInTheDocument();
  });
});
