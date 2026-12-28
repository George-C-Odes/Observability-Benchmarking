'use client';

import { useLogCrash } from './hooks/useLogCrash';

const TITLE = 'The dashboard crashed';

/**
 * Last resort for errors in the layout or the theme. It replaces the whole document,
 * so it uses nothing that may be broken itself, such as MUI or the providers.
 */
export default function GlobalError({ error }: { error: unknown }) {
  useLogCrash('Layout', TITLE, error);

  return (
    <html lang="en" style={{ colorScheme: 'light dark' }}>
      <body style={{ fontFamily: 'system-ui, sans-serif', margin: '2rem' }}>
        <title>{TITLE}</title>
        <main role="alert">
          <h1>{TITLE}</h1>
          <p>{error instanceof Error ? error.message : String(error)}</p>
        </main>
        <button
          type="button"
          style={{ minHeight: 44, padding: '0 1rem', font: 'inherit' }}
          onClick={() => window.location.reload()}
        >
          Reload page
        </button>
      </body>
    </html>
  );
}
