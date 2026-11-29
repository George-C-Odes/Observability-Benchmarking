import { afterEach, describe, expect, it, vi } from 'vitest';

async function loadConfig() {
  vi.resetModules();
  return (await import('@/lib/config')).orchestratorConfig;
}

afterEach(() => vi.unstubAllEnvs());

describe('orchestratorConfig', () => {
  it('reads the orchestrator URL and API key from the server environment', async () => {
    vi.stubEnv('ORCH_URL', 'http://orchestrator:3002');
    vi.stubEnv('ORCH_API_KEY', 'compose-secret');

    expect(await loadConfig()).toEqual({
      url: 'http://orchestrator:3002',
      apiKey: 'compose-secret',
    });
  });

  it('falls back to local development defaults when variables are unset or empty', async () => {
    vi.stubEnv('ORCH_URL', '');
    vi.stubEnv('ORCH_API_KEY', undefined);

    expect(await loadConfig()).toEqual({ url: 'http://localhost:3002', apiKey: 'change-me' });
  });

  it('resolves values once at module load', async () => {
    vi.stubEnv('ORCH_URL', 'http://first:3002');
    const config = await loadConfig();
    vi.stubEnv('ORCH_URL', 'http://second:3002');

    expect(config.url).toBe('http://first:3002');
  });
});
