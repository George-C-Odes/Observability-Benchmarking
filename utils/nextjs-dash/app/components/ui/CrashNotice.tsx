import { Alert, AlertTitle, Button, Stack } from '@mui/material';

type CrashNoticeProps = {
  title: string;
  error: unknown;
  /** Omit it where only a reload can help. */
  onRetry?: () => void;
};

/** Shown in place of a part of the dashboard that threw while rendering. */
export function CrashNotice({ title, error, onRetry }: CrashNoticeProps) {
  return (
    <Alert severity="error">
      <AlertTitle>{title}</AlertTitle>
      {error instanceof Error ? error.message : String(error)}
      <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
        {onRetry && (
          <Button variant="contained" color="error" onClick={onRetry}>
            Try again
          </Button>
        )}
        <Button variant="outlined" color="inherit" onClick={() => window.location.reload()}>
          Reload page
        </Button>
      </Stack>
    </Alert>
  );
}
