'use client';

import RefreshIcon from '@mui/icons-material/Refresh';
import { BusyButton, type BusyButtonProps } from './BusyButton';

/** Reloads what is on the page, and keeps the focus meanwhile. */
export function ReloadButton(props: Omit<BusyButtonProps, 'startIcon'>) {
  return <BusyButton {...props} startIcon={<RefreshIcon />} />;
}
