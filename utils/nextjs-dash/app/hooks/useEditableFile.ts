'use client';

import { useEffect, useState } from 'react';
import { apiErrorReason, withReason } from '@/lib/apiError';
import { createClientLogger } from '@/lib/clientLogger';
import type { EditableFile, Loaded } from '@/lib/editableFile';

const clientLogger = createClientLogger('EditableFile');

type Message = { type: 'success' | 'error'; text: string };

function describeFailure(text: string, error: unknown): Message {
  clientLogger.error(text, error);
  // An HttpError carries the response body.
  const reason = apiErrorReason((error as { bodyText?: unknown } | null)?.bodyText);
  return { type: 'error', text: withReason(text, reason) };
}

async function readContent<T, Draft>(file: EditableFile<T, Draft>) {
  const saved = await file.read();
  return { saved, draft: file.toDraft(saved.data) };
}

/**
 * Loads, reloads and saves a file, and holds the user's edits to it.
 *
 * @param file must be the same object on every render
 */
export function useEditableFile<T, Draft>(file: EditableFile<T, Draft>) {
  /**
   * The file as last loaded or saved, and the edits. Null until the first successful load:
   * saving before that would overwrite unseen content.
   */
  const [content, setContent] = useState<{ saved: Loaded<T>; draft: Draft } | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloading, setReloading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  useEffect(() => {
    let current = true;
    const loadFirst = async () => {
      try {
        const loaded = await readContent(file);
        if (current) setContent(loaded);
      } catch (error) {
        if (current) setMessage(describeFailure(`Failed to load ${file.name}`, error));
      } finally {
        if (current) setLoading(false);
      }
    };
    void loadFirst();
    return () => {
      current = false;
    };
  }, [file]);

  /** Reads the file again, which discards the edits. */
  const reload = async () => {
    setReloading(true);
    setMessage(null);
    try {
      setContent(await readContent(file));
    } catch (error) {
      setMessage(describeFailure(`Failed to load ${file.name}`, error));
    } finally {
      setReloading(false);
    }
  };

  /** Returns whether the file was saved. */
  const save = async (data: T, successText: string): Promise<boolean> => {
    if (!content) return false;
    setSaving(true);
    setMessage(null);
    try {
      const { version } = await file.write({ data, version: content.saved.version });
      // Without a new version, keep the old one: a needless refusal is safer than no check.
      const savedVersion = version ?? content.saved.version;
      setContent((latest) => {
        if (!latest) return latest;
        const held = file.afterSave?.(data, latest.draft) ?? { data, draft: latest.draft };
        return { saved: { data: held.data, version: savedVersion }, draft: held.draft };
      });
      setMessage({ type: 'success', text: successText });
      return true;
    } catch (error) {
      setMessage(describeFailure(`Failed to save ${file.name}`, error));
      return false;
    } finally {
      setSaving(false);
    }
  };

  return {
    saved: content?.saved.data ?? null,
    draft: content?.draft ?? null,
    setDraft: (update: (draft: Draft) => Draft) =>
      setContent((latest) => latest && { ...latest, draft: update(latest.draft) }),
    loading,
    reloading,
    saving,
    message,
    dismissMessage: () => setMessage(null),
    reload,
    save,
  };
}
