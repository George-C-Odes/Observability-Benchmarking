'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createClientLogger } from '@/lib/clientLogger';

const clientLogger = createClientLogger('Clipboard');

const FEEDBACK_MS = 2_000;

/** Copies text, and remembers for a moment which text it was. */
export function useCopyFeedback() {
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const mountedRef = useRef(false);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      window.clearTimeout(timerRef.current);
    };
  }, []);

  const copy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch (error) {
      clientLogger.error('Failed to copy to clipboard', error);
      return;
    }
    if (!mountedRef.current) return;
    window.clearTimeout(timerRef.current);
    setCopiedText(text);
    timerRef.current = window.setTimeout(() => setCopiedText(null), FEEDBACK_MS);
  }, []);

  return { copiedText, copy };
}
