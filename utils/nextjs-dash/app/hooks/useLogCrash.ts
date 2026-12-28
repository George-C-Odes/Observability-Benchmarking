'use client';

import { useEffect } from 'react';
import { createClientLogger } from '@/lib/clientLogger';

/** Logs a render error once, so that it also shows up in the Logs tab. */
export function useLogCrash(scope: string, title: string, error: unknown): void {
  useEffect(() => {
    createClientLogger(scope).error(title, error);
  }, [scope, title, error]);
}
