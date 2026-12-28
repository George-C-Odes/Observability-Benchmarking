import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

import ScriptRunner from '@/app/components/ScriptRunner';
import { silenceConsole } from '@/__tests__/_helpers/consoleSpy';
import {
  installMockGlobals,
  restoreMockGlobals,
} from '@/__tests__/_helpers/useJobRunner.test-helpers';

let submitted: string[];
let submitAnswer: PromiseWithResolvers<Response>;

beforeEach(async () => {
  installMockGlobals();
  silenceConsole();
  submitted = [];
  submitAnswer = Promise.withResolvers();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === '/api/orchestrator/submit') {
      submitted.push((JSON.parse(String(init?.body)) as { command: string }).command);
      return submitAnswer.promise;
    }
    if (url === '/api/env')
      return Response.json({ content: '', validation: { loaded: true, hostRepoSet: true } });
    if (url !== '/api/scripts') return Response.json({});
    return Response.json({
      scripts: ['A', 'B'].map((name) => ({
        name,
        description: '',
        command: `run ${name}`,
        category: 'test',
      })),
    });
  });
  render(<ScriptRunner />);
  await screen.findByRole('button', { name: 'Execute A' });
});

afterEach(() => {
  restoreMockGlobals();
  vi.restoreAllMocks();
});

const button = (name: string) => screen.getByRole('button', { name });
const answer = (response: Response) => act(async () => submitAnswer.resolve(response));

describe('while a script is being submitted', () => {
  it('starts no second one, and keeps track of the first', async () => {
    fireEvent.click(button('Execute A'));
    expect(button('Execute B')).toHaveAttribute('aria-disabled', 'true');
    expect(button('Execute B')).toHaveAttribute('title', 'Another script is being started.');
    // The reason is about the others, not about the script that is starting.
    expect(button('Executing... A')).not.toHaveAccessibleDescription();
    fireEvent.click(button('Execute B'));
    fireEvent.click(button('Executing... A'));
    // A reset would drop the job that is about to start.
    fireEvent.click(screen.getByText('Clear'));
    expect(submitted).toEqual(['run A']);

    await answer(Response.json({ jobId: 'job-a' }));
    expect(screen.getByText('job-a')).toBeInTheDocument();
    expect(screen.getByText('Running "A"…')).toBeInTheDocument();
    expect(button('Execute B')).toHaveAttribute('aria-disabled', 'true');
  });

  it('allows another one after a refusal', async () => {
    fireEvent.click(button('Execute A'));
    await answer(Response.json({ error: 'busy' }, { status: 503 }));
    fireEvent.click(button('Execute B'));
    expect(submitted).toEqual(['run A', 'run B']);
  });
});

it('moves the focus out of the custom command box before it closes', async () => {
  const toggle = button('Custom Command');
  fireEvent.click(toggle);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'docker compose ps' } });
  button('Execute').focus();
  fireEvent.click(button('Execute'));
  expect(button('Execute')).toHaveFocus();
  expect(button('Execute')).not.toHaveAccessibleDescription();
  await answer(Response.json({ jobId: 'job-c' }));
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(toggle).toHaveFocus();

  fireEvent.click(toggle);
  button('Cancel').focus();
  fireEvent.click(button('Cancel'));
  expect(toggle).toHaveFocus();
});
