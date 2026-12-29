import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cutsOffDashboard,
  followServiceAction,
  isActionSupported,
  needsConfirmation,
  type ServiceActionClient,
} from '@/lib/serviceAction';

const up = { name: 'grafana', status: 'up' } as const;
const down = { name: 'grafana', status: 'down', error: 'connection refused' } as const;

describe('followServiceAction', () => {
  const client = {
    readJob: vi.fn<ServiceActionClient['readJob']>(),
    readOne: vi.fn<ServiceActionClient['readOne']>(),
  };
  const controller = () => new AbortController();
  const follow = (action: 'start' | 'stop' | 'restart', signal = controller().signal) =>
    followServiceAction(client, { service: 'grafana', action, jobId: 'job-1' }, signal);

  beforeEach(() => {
    vi.useFakeTimers();
    client.readJob.mockReset().mockResolvedValue({ status: 'SUCCEEDED' });
    client.readOne.mockReset().mockResolvedValue(up);
  });
  afterEach(() => vi.useRealTimers());

  it('checks the service only after the job has ended', async () => {
    client.readJob
      .mockResolvedValueOnce({ status: 'QUEUED' })
      .mockResolvedValueOnce({ status: 'RUNNING' });
    const outcome = follow('restart');
    await vi.advanceTimersByTimeAsync(1000);
    // Still up from before the restart, which must not count.
    expect(client.readOne).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    expect(await outcome).toEqual({ result: 'reached', health: up });
  });

  it.each([
    ['start', down, up],
    ['stop', up, down],
  ] as const)('waits until a %s has taken effect', async (action, before, after) => {
    client.readOne
      .mockResolvedValueOnce(before)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(after);
    const outcome = follow(action);
    await vi.runAllTimersAsync();
    expect(await outcome).toEqual({ result: 'reached', health: after });
  });

  it.each(['FAILED', 'CANCELED'] as const)(
    'reports a %s job with its last line',
    async (status) => {
      client.readJob.mockResolvedValue({ status, lastLine: 'no such service' });
      expect(await follow('start')).toEqual({ result: 'failed', reason: 'no such service' });
      expect(client.readOne).not.toHaveBeenCalled();
    },
  );

  it('gives up on a service that does not come up', async () => {
    client.readOne.mockResolvedValue(down);
    const started = Date.now();
    const outcome = follow('start');
    await vi.runAllTimersAsync();
    expect(await outcome).toEqual({ result: 'not-reached', health: down });
    expect(Date.now() - started).toBeGreaterThan(60_000);
    expect(Date.now() - started).toBeLessThan(200_000);
  });

  it('waits for a long job, such as one that builds an image', async () => {
    client.readJob.mockResolvedValue({ status: 'RUNNING' });
    const settled = vi.fn();
    const outcome = follow('start').then(settled);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(settled).not.toHaveBeenCalled();
    client.readJob.mockResolvedValue({ status: 'SUCCEEDED' });
    await vi.runAllTimersAsync();
    await outcome;
    expect(settled).toHaveBeenCalledWith({ result: 'reached', health: up });
  });

  it('rides out a short outage and checks the service if the job was forgotten', async () => {
    // What restarting the orchestrator itself looks like.
    client.readJob
      .mockRejectedValueOnce(new Error('502'))
      .mockRejectedValueOnce(new Error('502'))
      .mockResolvedValueOnce(null);
    const outcome = follow('restart');
    await vi.runAllTimersAsync();
    expect(await outcome).toEqual({ result: 'reached', health: up });
  });

  it('gives up when contact is lost for long', async () => {
    client.readJob.mockRejectedValue(new Error('502'));
    const outcome = follow('stop');
    await vi.runAllTimersAsync();
    expect(await outcome).toEqual({ result: 'lost-contact' });
  });

  it('stops at once when aborted', async () => {
    client.readJob.mockResolvedValue({ status: 'RUNNING' });
    const abort = controller();
    const outcome = follow('start', abort.signal);
    const rejected = expect(outcome).rejects.toThrow('aborted');
    await vi.advanceTimersByTimeAsync(1500);
    const calls = client.readJob.mock.calls.length;
    abort.abort();
    await rejected;
    expect(vi.getTimerCount()).toBe(0);
    expect(client.readJob).toHaveBeenCalledTimes(calls);
  });
});

describe('service action rules', () => {
  it.each([
    // service, action, cuts off the dashboard, needs confirmation, supported
    ['grafana', 'start', false, false, true],
    ['grafana', 'stop', false, false, true],
    ['grafana', 'delete', false, true, true],
    ['grafana', 'recreate', false, false, true],
    ['nextjs-dash', 'stop', true, true, true],
    ['nextjs-dash', 'delete', true, true, true],
    ['nextjs-dash', 'restart', false, false, true],
    ['orchestrator', 'stop', true, true, true],
    ['orchestrator', 'restart', false, false, true],
    ['orchestrator', 'recreate', false, false, false],
  ] as const)('%s %s', (service, action, cutsOff, confirm, supported) => {
    const request = { service, action };
    expect(cutsOffDashboard(request)).toBe(cutsOff);
    expect(needsConfirmation(request)).toBe(confirm);
    expect(isActionSupported(request)).toBe(supported);
  });
});
