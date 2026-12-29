import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useServiceHealth } from '@/app/hooks/useServiceHealth';
import type { ServiceHealthClient } from '@/lib/serviceHealthClient';
import type { ServiceHealth } from '@/lib/serviceHealthModel';

vi.mock('@/app/hooks/useRuntimeConfig', () => ({
  useServiceActionsConfig: () => ({ enabled: {} }),
}));

afterEach(() => vi.useRealTimers());

const health = (name: string, status: ServiceHealth['status'] = 'up'): ServiceHealth => ({
  name,
  status,
});

async function setup() {
  const client = {
    readAll: vi
      .fn<ServiceHealthClient['readAll']>()
      .mockResolvedValue([health('alloy'), health('grafana')]),
    readOne: vi.fn<ServiceHealthClient['readOne']>(),
    submitAction: vi.fn<ServiceHealthClient['submitAction']>().mockResolvedValue('job-1'),
    readJob: vi.fn<ServiceHealthClient['readJob']>().mockResolvedValue({ status: 'SUCCEEDED' }),
  };
  const hook = renderHook(() => useServiceHealth(client));
  await act(async () => {});
  return { ...hook, client };
}

describe('useServiceHealth concurrent reads', () => {
  it.each([false, true])(
    'keeps each service busy until its own refresh settles (failure=%s)',
    async (failure) => {
      const { result, client } = await setup();
      const alloy = Promise.withResolvers<ServiceHealth | null>();
      const grafana = Promise.withResolvers<ServiceHealth | null>();
      client.readOne.mockReturnValueOnce(alloy.promise).mockReturnValueOnce(grafana.promise);
      let first: Promise<void>, second: Promise<void>;
      act(() => {
        first = result.current.refreshService('alloy');
        second = result.current.refreshService('grafana');
      });
      expect([...result.current.refreshing].sort()).toEqual(['alloy', 'grafana']);
      await act(async () => {
        if (failure) alloy.reject(new Error('offline'));
        else alloy.resolve(health('alloy', 'down'));
        await first;
      });
      expect([...result.current.refreshing]).toEqual(['grafana']);
      await act(async () => {
        grafana.resolve(health('grafana'));
        await second;
      });
      expect(result.current.refreshing.size).toBe(0);
    },
  );

  it('does not let an older individual read overwrite Refresh All or its timestamp', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { result, client } = await setup();
    const older = Promise.withResolvers<ServiceHealth | null>();
    client.readOne.mockReturnValueOnce(older.promise);
    let pending: Promise<void>;
    act(() => {
      pending = result.current.refreshService('alloy');
    });
    client.readAll.mockResolvedValueOnce([health('alloy', 'down'), health('grafana')]);
    await act(async () => {
      await result.current.fetchAllServices();
    });
    const updated = result.current.lastUpdatedAt;
    vi.setSystemTime(Date.now() + 5000);
    await act(async () => {
      older.resolve(health('alloy'));
      await pending;
    });
    expect(result.current.services.find((s) => s.name === 'alloy')?.status).toBe('down');
    expect(result.current.lastUpdatedAt).toBe(updated);
  });

  it.each([false, true])(
    'preserves a newer individual result when an older list finishes (omitted=%s)',
    async (omitted) => {
      const { result, client } = await setup();
      const older = Promise.withResolvers<ServiceHealth[]>();
      client.readAll.mockReturnValueOnce(older.promise);
      let pending: Promise<void>;
      act(() => {
        pending = result.current.fetchAllServices();
      });
      client.readOne.mockResolvedValueOnce(health('alloy', 'down'));
      await act(async () => {
        await result.current.refreshService('alloy');
      });
      await act(async () => {
        older.resolve(
          omitted ? [health('grafana', 'down')] : [health('alloy'), health('grafana', 'down')],
        );
        await pending;
      });
      expect(result.current.services.map((s) => [s.name, s.status])).toEqual([
        ['alloy', 'down'],
        ['grafana', 'down'],
      ]);
    },
  );

  it('keeps duplicate refreshes busy and accepts only the latest result for a service', async () => {
    const { result, client } = await setup();
    const older = Promise.withResolvers<ServiceHealth | null>();
    client.readOne
      .mockReturnValueOnce(older.promise)
      .mockResolvedValueOnce(health('alloy', 'down'));
    let pending: Promise<void>;
    act(() => {
      pending = result.current.refreshService('alloy');
    });
    await act(async () => {
      await result.current.refreshService('alloy');
    });
    expect(result.current.refreshing.has('alloy')).toBe(true);
    await act(async () => {
      older.resolve(health('alloy'));
      await pending;
    });
    expect(result.current.refreshing.size).toBe(0);
    expect(result.current.services[0].status).toBe('down');
  });
});

describe('useServiceHealth actions', () => {
  type Hook = Awaited<ReturnType<typeof setup>>['result'];
  const statuses = (result: Hook) =>
    Object.fromEntries(result.current.services.map((s) => [s.name, s.status]));

  it('shows the new status by itself once the action has taken effect', async () => {
    const { result, client } = await setup();
    const job = Promise.withResolvers<{ status: 'SUCCEEDED' }>();
    client.readJob.mockReturnValueOnce(job.promise);
    client.readOne.mockResolvedValue(health('grafana', 'down'));

    await act(
      async () => void result.current.submitDockerControl({ service: 'grafana', action: 'stop' }),
    );
    expect(statuses(result)).toEqual({ alloy: 'up', grafana: 'pending' });

    await act(async () => job.resolve({ status: 'SUCCEEDED' }));
    expect(statuses(result)).toEqual({ alloy: 'up', grafana: 'down' });
    expect(result.current.acting.size).toBe(0);
    expect(result.current.message).toMatchObject({
      type: 'success',
      text: 'Finished stop for grafana. It is down.',
    });
  });

  it('keeps the new status when an older full refresh ends after the action', async () => {
    const { result, client } = await setup();
    const job = Promise.withResolvers<{ status: 'SUCCEEDED' }>();
    client.readJob.mockReturnValueOnce(job.promise);
    client.readOne.mockResolvedValue(health('grafana', 'down'));
    const older = Promise.withResolvers<ServiceHealth[]>();
    client.readAll.mockReturnValueOnce(older.promise);

    await act(
      async () => void result.current.submitDockerControl({ service: 'grafana', action: 'stop' }),
    );
    await act(async () => void result.current.fetchAllServices());
    await act(async () => job.resolve({ status: 'SUCCEEDED' }));
    await act(async () => older.resolve([health('alloy', 'down'), health('grafana')]));
    expect(statuses(result)).toEqual({ alloy: 'down', grafana: 'down' });
  });

  it('keeps each service busy until its own action ends', async () => {
    const { result, client } = await setup();
    const alloy = Promise.withResolvers<string>();
    client.submitAction.mockReturnValueOnce(alloy.promise).mockRejectedValueOnce(new Error('busy'));
    client.readOne.mockResolvedValue(health('grafana'));

    await act(
      async () => void result.current.submitDockerControl({ service: 'alloy', action: 'restart' }),
    );
    await act(
      async () =>
        void result.current.submitDockerControl({ service: 'grafana', action: 'restart' }),
    );
    expect(statuses(result)).toEqual({ alloy: 'pending', grafana: 'up' });

    // A full refresh reads the old state while the action is still running.
    await act(async () => void (await result.current.fetchAllServices()));
    expect(statuses(result)).toEqual({ alloy: 'pending', grafana: 'up' });
    expect([...result.current.acting]).toEqual(['alloy']);
  });

  it('says why a command failed and shows the real status again', async () => {
    const { result, client } = await setup();
    client.readJob.mockResolvedValue({ status: 'FAILED', lastLine: 'no such service: grafana' });
    client.readOne.mockResolvedValue(health('grafana'));
    await act(
      async () => void result.current.submitDockerControl({ service: 'grafana', action: 'stop' }),
    );
    expect(result.current.message).toMatchObject({
      type: 'error',
      text: 'Failed to stop grafana: no such service: grafana',
    });
    expect(statuses(result)).toEqual({ alloy: 'up', grafana: 'up' });
  });

  it('says when a service did not come up', async () => {
    vi.useFakeTimers();
    const { result, client } = await setup();
    const broken = { ...health('grafana', 'down'), error: 'connection refused' };
    client.readOne.mockResolvedValue(broken);
    await act(async () => {
      void result.current.submitDockerControl({ service: 'grafana', action: 'restart' });
      await vi.runAllTimersAsync();
    });
    expect(result.current.message).toMatchObject({
      type: 'error',
      text: 'Finished restart for grafana, but it is still down: connection refused',
    });
    expect(statuses(result).grafana).toBe('down');
  });

  it('stops following when unmounted', async () => {
    vi.useFakeTimers();
    const { result, client, unmount } = await setup();
    client.readJob.mockResolvedValue({ status: 'RUNNING' });
    await act(
      async () => void result.current.submitDockerControl({ service: 'grafana', action: 'stop' }),
    );
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
