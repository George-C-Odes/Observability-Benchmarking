'use client';

import { useState } from 'react';
import { ConfirmDialog } from './ConfirmDialog';
import { ReloadButton } from './ReloadButton';

type ReloadFileButtonProps = {
  busy: boolean;
  disabled: boolean;
  /** Whether reloading would discard edits. The user has to confirm that. */
  dirty: boolean;
  onReload: () => void;
};

export function ReloadFileButton({ busy, disabled, dirty, onReload }: ReloadFileButtonProps) {
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <ReloadButton
        variant="outlined"
        busy={busy}
        disabled={disabled}
        onClick={dirty ? () => setConfirming(true) : onReload}
      >
        Reload
      </ReloadButton>
      <ConfirmDialog
        open={confirming}
        title="Discard your changes?"
        text="You have changes that are not saved. Reloading replaces them with what is in the file."
        confirmLabel="Discard and reload"
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          onReload();
        }}
      />
    </>
  );
}
