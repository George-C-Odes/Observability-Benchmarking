'use client';

import { cutsOffDashboard, type ServiceActionRequest } from '@/lib/serviceAction';
import { ConfirmDialog } from '@/app/components/ui/ConfirmDialog';

function describeConsequences({ service, action }: ServiceActionRequest): string {
  if (cutsOffDashboard({ service, action })) {
    return `The dashboard needs ${service} to run commands, so it can't start it again. You will have to do that outside the dashboard.`;
  }
  return 'This stops the container and removes it, with everything stored only inside it. The image and named volumes are kept, and Start creates the container again.';
}

type ConfirmActionDialogProps = {
  open: boolean;
  /** Kept while the dialog closes, so that its text doesn't vanish first. */
  request: ServiceActionRequest | null;
  onCancel: () => void;
  onConfirm: (request: ServiceActionRequest) => void;
  /** Called once the dialog is gone, whichever way it was closed. */
  onClosed: () => void;
};

export function ConfirmActionDialog({ request, onConfirm, ...props }: ConfirmActionDialogProps) {
  if (!request) return null;
  const verb = request.action === 'delete' ? 'Delete' : 'Stop';
  return (
    <ConfirmDialog
      {...props}
      title={`${verb} ${request.service}?`}
      text={describeConsequences(request)}
      confirmLabel={verb}
      onConfirm={() => onConfirm(request)}
    />
  );
}
