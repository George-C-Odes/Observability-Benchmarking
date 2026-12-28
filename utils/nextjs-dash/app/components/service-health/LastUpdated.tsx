'use client';

import { useEffect, useState } from 'react';
import { formatLastUpdated } from '@/lib/serviceHealthModel';

/**
 * Ageing "last updated" label.
 *
 * It owns its clock so that a tick re-renders this text only, never the service
 * cards around it. Unchanged text ("2m ago") does not re-render at all. Give it
 * a `key` derived from `updatedAt` so a new timestamp shows immediately.
 */
export function LastUpdated({ updatedAt }: { updatedAt: Date }) {
  const [text, setText] = useState(() => formatLastUpdated(updatedAt, Date.now()));

  useEffect(() => {
    const id = window.setInterval(() => setText(formatLastUpdated(updatedAt, Date.now())), 1_000);
    return () => window.clearInterval(id);
  }, [updatedAt]);

  return <>{text}</>;
}
