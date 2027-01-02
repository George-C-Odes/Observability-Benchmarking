import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// ── Module mocks ──────────────────────────────────────────────────────

vi.mock(
  '@/lib/clientLogger',
  async () => (await import('@/__tests__/_helpers/componentModuleMocks')).CLIENT_LOGGER_MODULE_MOCK,
);

import EnvEditor from '@/app/components/EnvEditor';

// ── Helpers ───────────────────────────────────────────────────────────

const SAMPLE_ENV = `# Output folder
EXPORT_DIR: /home/user/results
# FYI: read-only value
COMPOSE_PROJECT_NAME: obs-bench
# Load settings
RATE: 100
DURATION: 30s`;

function mockFetchEnv(content = SAMPLE_ENV) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url === '/api/env' && method === 'GET') {
        return new Response(JSON.stringify({ content }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url === '/api/env' && method === 'POST') {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response('Not found', { status: 404 });
    },
  );
}

function mockFetchEnvError() {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('Server error', { status: 500 }));
}

// ── Setup / teardown ──────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

// ── Tests ─────────────────────────────────────────────────────────────

describe('EnvEditor', () => {
  it('shows loading spinner initially', () => {
    // Don't resolve fetch yet
    vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(() => {}));
    render(<EnvEditor />);
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('renders the heading after loading', async () => {
    mockFetchEnv();
    render(<EnvEditor />);

    expect(await screen.findByText('Environment Configuration Editor')).toBeInTheDocument();
  });

  it('displays parsed environment variables as text fields', async () => {
    mockFetchEnv();
    render(<EnvEditor />);

    // Wait for loading to finish
    await waitFor(() => {
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    });

    expect(screen.getByLabelText('EXPORT_DIR')).toBeInTheDocument();
    expect(screen.getByLabelText('EXPORT_DIR')).toHaveValue('/home/user/results');
    expect(screen.getByLabelText('COMPOSE_PROJECT_NAME')).toBeInTheDocument();
    expect(screen.getByLabelText('RATE')).toBeInTheDocument();
    expect(screen.getByLabelText('DURATION')).toBeInTheDocument();
  });

  it('marks FYI-commented variables as read-only (disabled)', async () => {
    mockFetchEnv();
    render(<EnvEditor />);

    await waitFor(() => {
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    });

    // COMPOSE_PROJECT_NAME has "FYI" in its comment → disabled
    expect(screen.getByLabelText('COMPOSE_PROJECT_NAME')).toBeDisabled();
    // EXPORT_DIR does not have "FYI" → enabled
    expect(screen.getByLabelText('EXPORT_DIR')).not.toBeDisabled();
  });

  it('shows error message when fetch fails', async () => {
    mockFetchEnvError();
    render(<EnvEditor />);

    expect(await screen.findByText('Failed to load environment file')).toBeInTheDocument();
  });

  it('allows editing a variable value', async () => {
    mockFetchEnv();
    const user = userEvent.setup();
    render(<EnvEditor />);

    await waitFor(() => {
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    });

    const rateInput = screen.getByLabelText('RATE');
    await user.clear(rateInput);
    await user.type(rateInput, '200');
    expect(rateInput).toHaveValue('200');
  });

  it('saves changes when Save button is clicked', async () => {
    mockFetchEnv();
    const user = userEvent.setup();
    render(<EnvEditor />);

    await waitFor(() => {
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    });

    const saveBtn = screen.getByRole('button', { name: /Save Changes/i });
    await user.click(saveBtn);

    // Expect success message
    expect(await screen.findByText('Environment file saved successfully!')).toBeInTheDocument();

    // Verify POST was called
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/env',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('shows error when save fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();

        if (url === '/api/env' && method === 'GET') {
          return new Response(JSON.stringify({ content: SAMPLE_ENV }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (url === '/api/env' && method === 'POST') {
          return Response.json({ message: 'File is read-only' }, { status: 502 });
        }

        return new Response('Not found', { status: 404 });
      },
    );

    const user = userEvent.setup();
    render(<EnvEditor />);

    await waitFor(() => {
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Save Changes/i }));

    expect(
      await screen.findByText('Failed to save environment file: File is read-only'),
    ).toBeInTheDocument();
  });

  it('reloads env file when Reload button is clicked', async () => {
    mockFetchEnv();
    const user = userEvent.setup();
    render(<EnvEditor />);

    await waitFor(() => {
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    });

    mockFetchEnv('EXPORT_DIR: /updated/path\nRATE: 999');

    await user.click(screen.getByRole('button', { name: /Reload/i }));

    await waitFor(() => expect(screen.getByLabelText('EXPORT_DIR')).toHaveValue('/updated/path'));
    expect(screen.getByLabelText('RATE')).toHaveValue('999');
  });

  it('parses multi-colon values correctly (e.g. paths with colons)', async () => {
    mockFetchEnv('URL: http://localhost:8080');
    render(<EnvEditor />);

    await waitFor(() => {
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    });

    expect(screen.getByLabelText('URL')).toHaveValue('http://localhost:8080');
  });

  it('dismisses alert when close button is clicked', async () => {
    mockFetchEnv();
    const user = userEvent.setup();
    render(<EnvEditor />);

    await waitFor(() => {
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    });

    // Save to trigger success message
    await user.click(screen.getByRole('button', { name: /Save Changes/i }));
    expect(await screen.findByText('Environment file saved successfully!')).toBeInTheDocument();

    // Close the alert
    const closeBtn = screen.getByRole('button', { name: /close/i });
    await user.click(closeBtn);

    expect(screen.queryByText('Environment file saved successfully!')).not.toBeInTheDocument();
  });

  it('explains a hidden value, and saves it unchanged with other edits', async () => {
    mockFetchEnv('ORCH_API_KEY: ********\nRATE: 1');
    render(<EnvEditor />);
    const key = await screen.findByLabelText('ORCH_API_KEY');
    expect(key).toHaveAccessibleDescription(/^Hidden\./);
    expect(screen.getByLabelText('RATE')).not.toHaveAccessibleDescription();

    fireEvent.change(screen.getByLabelText('RATE'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await screen.findByText(/saved successfully/);
    const body = JSON.parse(String(vi.mocked(fetch).mock.lastCall?.[1]?.body)) as {
      content: string;
    };
    expect(body.content).toBe('ORCH_API_KEY: ********\nRATE: 2');

    fireEvent.change(key, { target: { value: 'new' } });
    expect(key).not.toHaveAccessibleDescription();
  });

  it('forgets a key once it is saved, but keeps what was typed during the save', async () => {
    const posted: string[] = [];
    let finishSave = () => {};
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if (init?.method !== 'POST') {
        return Response.json({ content: 'ORCH_API_KEY: ********\nRATE: 1', version: 'v1' });
      }
      posted.push((JSON.parse(String(init.body)) as { content: string }).content);
      await new Promise<void>((resolve) => {
        finishSave = resolve;
      });
      return Response.json({ success: true, version: 'v1' });
    });
    render(<EnvEditor />);
    const key = await screen.findByLabelText('ORCH_API_KEY');
    const type = (field: HTMLElement, value: string) =>
      fireEvent.change(field, { target: { value } });
    const save = async (typedMeanwhile = () => {}) => {
      const count = posted.length;
      fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(posted).toHaveLength(count + 1));
      typedMeanwhile();
      await act(async () => finishSave());
      await screen.findByText(/saved successfully/);
    };

    type(key, 'first ');
    await save(() => type(screen.getByLabelText('RATE'), '2'));
    expect(key).toHaveValue('********');
    expect(screen.getByLabelText('RATE')).toHaveValue('2');

    // The key may have been changed elsewhere by now, so this save must not contain the old one.
    await save();
    type(key, 'second');
    await save(() => type(key, 'third'));
    expect(key).toHaveValue('third');
    await save();
    expect(posted).toEqual([
      'ORCH_API_KEY: first \nRATE: 1',
      'ORCH_API_KEY: ********\nRATE: 2',
      'ORCH_API_KEY: second\nRATE: 2',
      'ORCH_API_KEY: third\nRATE: 2',
    ]);
  });

  it('renders subtitle text', async () => {
    mockFetchEnv();
    render(<EnvEditor />);

    expect(
      await screen.findByText('Edit the configuration values of the compose/.env file'),
    ).toBeInTheDocument();
  });

  describe('when the file changes elsewhere', () => {
    const conflict = 'The file was changed after it was loaded.';
    /** Behaves like the orchestrator: a save must be based on the current version. */
    function mockVersionedFile() {
      const file = { content: SAMPLE_ENV, version: 1 };
      const versionTag = () => `v${file.version}`;
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
        if (init?.method !== 'POST') {
          return Response.json({ content: file.content, version: versionTag() });
        }
        const body = JSON.parse(String(init.body)) as { content: string; version?: string };
        if (body.version !== versionTag()) {
          return Response.json({ message: conflict }, { status: 409 });
        }
        file.content = body.content;
        file.version += 1;
        return Response.json({ success: true, version: versionTag() });
      });
      return file;
    }
    const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    const setRate = (value: string) =>
      fireEvent.change(screen.getByLabelText('RATE'), { target: { value } });

    it('saves repeatedly, but does not overwrite a change made elsewhere', async () => {
      const file = mockVersionedFile();
      render(<EnvEditor />);
      await screen.findByLabelText('RATE');
      for (const rate of ['111', '222']) {
        setRate(rate);
        save();
        expect(await screen.findByText(/saved successfully/)).toBeInTheDocument();
        expect(file.content).toContain(`RATE: ${rate}`);
      }

      file.content = 'RATE: from the IDE\n';
      file.version += 1;
      setRate('333');
      save();
      expect(
        await screen.findByText(`Failed to save environment file: ${conflict}`),
      ).toBeInTheDocument();
      expect(file.content).toBe('RATE: from the IDE\n');
      // The edit stays visible, so that it can be made again after a reload.
      expect(screen.getByLabelText('RATE')).toHaveValue('333');

      fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
      fireEvent.click(screen.getByRole('button', { name: 'Discard and reload' }));
      await waitFor(() => expect(screen.getByLabelText('RATE')).toHaveValue('from the IDE'));
      // Not findBy in between: the closing dialog still hides the page from role queries.
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
      setRate('444');
      save();
      expect(await screen.findByText(/saved successfully/)).toBeInTheDocument();
      expect(file.content).toBe('RATE: 444\n');
    });
  });

  it('asks before a reload that would discard edits', async () => {
    mockFetchEnv();
    render(<EnvEditor />);
    const rate = await screen.findByLabelText('RATE');
    fireEvent.change(rate, { target: { value: '200' } });
    const reload = screen.getByRole('button', { name: 'Reload' });
    reload.focus();
    fireEvent.click(reload);
    const dialog = screen.getByRole('alertdialog', { name: 'Discard your changes?' });
    expect(dialog).toHaveAccessibleDescription(/not saved/);
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(rate).toHaveValue('200');
    expect(reload).toHaveFocus();
    expect(fetch).toHaveBeenCalledTimes(1);

    fireEvent.click(reload);
    fireEvent.click(screen.getByRole('button', { name: 'Discard and reload' }));
    await waitFor(() => expect(rate).toHaveValue('100'));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(reload).toHaveFocus();

    // Undoing the edit by hand leaves nothing to discard.
    fireEvent.change(rate, { target: { value: '200' } });
    fireEvent.change(rate, { target: { value: '100' } });
    fireEvent.click(reload);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
  });

  it('keeps the fields in place while reloading, but not editable', async () => {
    const reload = Promise.withResolvers<Response>();
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ content: 'RATE: 1' }))
      .mockReturnValueOnce(reload.promise);
    render(<EnvEditor />);
    const field = await screen.findByLabelText('RATE');
    const button = screen.getByRole('button', { name: 'Reload' });
    button.focus();
    fireEvent.click(button);
    expect(button).toHaveFocus();
    expect(field.closest('[inert]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeDisabled();
    await act(async () => reload.resolve(Response.json({ content: 'RATE: 2' })));
    expect(field).toHaveValue('2');
    expect(field.closest('[inert]')).toBeNull();
  });

  it('does not allow saving a file that never loaded', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 502 }));
    render(<EnvEditor />);
    expect(await screen.findByText('Failed to load environment file')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeEnabled();
  });
});
