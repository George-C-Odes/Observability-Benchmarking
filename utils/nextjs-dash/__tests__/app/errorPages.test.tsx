import { fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import PageError from '@/app/error';
import GlobalError from '@/app/global-error';
import NotFound from '@/app/not-found';

type Listener = (event: 'jsdomError', listener: (error: Error) => void) => void;
/** The part of the environment's jsdom instance that this file uses. */
type Jsdom = { virtualConsole: { on: Listener; off: Listener } };

describe('error pages', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it.each([
    [new Error('chunk missing'), 'chunk missing'],
    ['thrown text', 'thrown text'],
  ])('says that the dashboard crashed, why, and logs it (%s)', (error, reason) => {
    render(<PageError error={error} />);
    expect(screen.getByRole('alert')).toHaveTextContent('The dashboard crashed');
    expect(screen.getByRole('alert')).toHaveTextContent(reason);
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeEnabled();
    expect(consoleError).toHaveBeenCalledWith('[client][Page]', 'The dashboard crashed', error);
  });

  it('renders a whole document without the providers when the layout crashes', () => {
    const html = renderToStaticMarkup(<GlobalError error={new Error('theme broken')} />);
    const page = new DOMParser().parseFromString(html, 'text/html');
    expect(page.documentElement.lang).toBe('en');
    expect(page.title).toBe('The dashboard crashed');
    expect(page.querySelector('[role=alert]')?.textContent).toContain('theme broken');
    expect(page.querySelector('button')?.textContent).toBe('Reload page');
  });

  it.each([
    ['page', PageError],
    ['layout', GlobalError],
  ])('reloads the dashboard after a %s crash', (_, ErrorPage) => {
    // jsdom cannot navigate. It reports the attempt on its virtual console instead.
    const { virtualConsole } = (window as unknown as { jsdom: Jsdom }).jsdom;
    const reported = vi.fn();
    virtualConsole.on('jsdomError', reported);
    onTestFinished(() => void virtualConsole.off('jsdomError', reported));

    render(<ErrorPage error="broken" />);
    expect(reported).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Reload page' }));
    expect(reported).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: expect.stringContaining('navigation') }),
    );
  });

  it('links an unknown address back to the dashboard', () => {
    render(<NotFound />);
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the dashboard' })).toHaveAttribute('href', '/');
  });
});
