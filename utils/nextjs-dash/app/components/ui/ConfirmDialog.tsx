'use client';

import { useId } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
} from '@mui/material';

/** Defined once: a new function on each render would move the focus back each time. */
const focusOnMount = (element: HTMLElement | null) => element?.focus();

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  /** What happens if the user goes on. */
  text: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
  /** Called once the dialog is gone, whichever way it was closed. */
  onClosed?: () => void;
};

/** Asks before something that is hard to undo. Focus starts on Cancel, the safe choice. */
export function ConfirmDialog({
  open,
  title,
  text,
  confirmLabel,
  onCancel,
  onConfirm,
  onClosed,
}: ConfirmDialogProps) {
  const id = useId();
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      role="alertdialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
      slotProps={{ transition: { onExited: onClosed } }}
    >
      <DialogTitle id={`${id}-title`}>{title}</DialogTitle>
      <DialogContent>
        <DialogContentText id={`${id}-text`}>{text}</DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button ref={focusOnMount} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          color="error"
          variant="contained"
          // The buttons can still be clicked while the closed dialog fades out.
          onClick={open ? onConfirm : undefined}
        >
          {confirmLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
