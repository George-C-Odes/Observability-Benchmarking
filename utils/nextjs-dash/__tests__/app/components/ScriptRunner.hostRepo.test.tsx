import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

import EnvEditor from '@/app/components/EnvEditor';
import ScriptRunner from '@/app/components/ScriptRunner';
import {
  installMockGlobals,
  restoreMockGlobals,
} from '@/__tests__/_helpers/useJobRunner.test-helpers';
import { silenceConsole } from '@/__tests__/_helpers/consoleSpy';

const NOT_SET = 'HOST_REPO not set in .env';
const UNREADABLE = /Can't read compose\/\.env/;

let hostRepo: string;
let envStatus: number;
/** When set, answers the next read of /api/env in place of the default response. */
let heldRead: Promise<Response> | null;

const envResponse = () =>
  envStatus === 200
    ? Response.json({
        content: `HOST_REPO: ${hostRepo}`,
        hostRepoSet: hostRepo !== '',
      })
    : Response.json({ error: 'down' }, { status: envStatus });

const executeButton = () => screen.getByRole('button', { name: /^Execute / });
/** The tooltip, which describes the button. */
const reason = () => executeButton().getAttribute('title');
const settle = () => act(async () => {});
const envReads = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([url, init]) => url === '/api/env' && (init?.method ?? 'GET') === 'GET')
    .length;

beforeEach(() => {
  installMockGlobals();
  silenceConsole();
  hostRepo = '';
  envStatus = 200;
  heldRead = null;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === '/api/scripts') {
      return Response.json({
        scripts: [{ name: 'Build', description: 'd', command: 'c', category: 'build-img' }],
      });
    }
    if (url !== '/api/env') return Response.json({});
    if (init?.method !== 'POST') {
      const held = heldRead;
      heldRead = null;
      return held ?? envResponse();
    }
    const { content } = JSON.parse(String(init.body)) as { content: string };
    hostRepo = content.replace('HOST_REPO:', '').trim();
    return Response.json({ success: true });
  });
});

afterEach(() => {
  restoreMockGlobals();
});

describe('Script Runner and HOST_REPO', () => {
  it('follows changes saved in the environment editor', async () => {
    render(
      <>
        <ScriptRunner />
        <EnvEditor />
      </>,
    );
    await settle();
    expect(executeButton()).toHaveAttribute('aria-disabled', 'true');
    expect(reason()).toBe(NOT_SET);
    // Without hovering, too.
    expect(screen.getByText(`Nothing can be executed: ${NOT_SET}`)).toBeVisible();

    const save = async (value: string) => {
      fireEvent.change(screen.getByLabelText('HOST_REPO'), { target: { value } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
      });
    };
    await save('/repo');
    expect(executeButton()).not.toHaveAttribute('aria-disabled');
    await save('');
    expect(executeButton()).toHaveAttribute('aria-disabled', 'true');
  });

  it('says that the file is unreadable when the orchestrator is down, and recovers', async () => {
    envStatus = 500;
    hostRepo = '/repo';
    render(<ScriptRunner />);
    await settle();
    expect(executeButton()).toHaveAttribute('aria-disabled', 'true');
    expect(reason()).toMatch(UNREADABLE);

    envStatus = 200;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    });
    expect(executeButton()).not.toHaveAttribute('aria-disabled');
  });

  it('asks for a rebuild when the orchestrator is too old to tell, and recovers', async () => {
    heldRead = Promise.resolve(Response.json({ content: 'HOST_REPO: /repo', version: 'v1' }));
    hostRepo = '/repo';
    render(<ScriptRunner />);
    await settle();
    expect(executeButton()).toHaveAttribute('aria-disabled', 'true');
    expect(reason()).toMatch(/orchestrator is older than this dashboard\. Rebuild both images/);
    expect(screen.queryByText(UNREADABLE)).not.toBeInTheDocument();

    await act(async () => void window.dispatchEvent(new Event('focus')));
    expect(executeButton()).not.toHaveAttribute('aria-disabled');
  });

  it('checks again on returning to the window, but only while blocked', async () => {
    render(<ScriptRunner />);
    await settle();
    hostRepo = '/repo';
    await act(async () => void window.dispatchEvent(new Event('focus')));
    expect(executeButton()).not.toHaveAttribute('aria-disabled');

    const reads = envReads();
    await act(async () => void window.dispatchEvent(new Event('focus')));
    expect(envReads()).toBe(reads);
  });

  it('keeps the newest answer when checks finish out of order', async () => {
    const slow = Promise.withResolvers<Response>();
    heldRead = slow.promise;
    render(<ScriptRunner />);
    await settle();
    expect(heldRead).toBeNull();
    hostRepo = '/repo';
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    });
    expect(executeButton()).not.toHaveAttribute('aria-disabled');
    await act(async () => {
      slow.resolve(Response.json({ hostRepoSet: false }));
    });
    expect(executeButton()).not.toHaveAttribute('aria-disabled');
  });
});
