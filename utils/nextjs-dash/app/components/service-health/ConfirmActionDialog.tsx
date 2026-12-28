'use client';

import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
} from '@mui/material';
import { cutsOffDashboard, type ServiceActionRequest } from '@/lib/serviceAction';

function describeConsequences({ service, action }: ServiceActionRequest): string {
  if (cutsOffDashboard({ service, action })) {
    return `The dashboard needs ${service} to run commands, so it can't start it again. You will have to do that outside the dashboard.`;
  }
  return 'This stops the container and removes it, with everything stored only inside it. The image and named volumes are kept, and Start creates the container again.';
}

/** Defined once: a new function on each render would move the focus back each time. */
const focusOnMount = (element: HTMLElement | null) => element?.focus();

interface ConfirmActionDialogProps {
  open: boolean;
  /** Kept while the dialog closes, so that its text doesn't vanish first. */
  request: ServiceActionRequest | null;
  onCancel: () => void;
  onConfirm: (request: ServiceActionRequest) => void;
  /** Called once the dialog is gone, whichever way it was closed. */
  onClosed: () => void;
}

/** Asks before an action that is hard to undo. Focus starts on Cancel, the safe choice. */
export function ConfirmActionDialog({
  open,
  request,
  onCancel,
  onConfirm,
  onClosed,
}: ConfirmActionDialogProps) {
  if (!request) return null;
  const verb = request.action === 'delete' ? 'Delete' : 'Stop';

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      role="alertdialog"
      aria-labelledby="confirm-action-title"
      aria-describedby="confirm-action-text"
      slotProps={{ transition: { onExited: onClosed } }}
    >
      <DialogTitle id="confirm-action-title">
        {verb} {request.service}?
      </DialogTitle>
      <DialogContent>
        <DialogContentText id="confirm-action-text">
          {describeConsequences(request)}
        </DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button ref={focusOnMount} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          color="error"
          variant="contained"
          // The buttons can still be clicked while the closed dialog fades out.
          onClick={open ? () => onConfirm(request) : undefined}
        >
          {verb}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
