import { Box, CircularProgress } from '@mui/material';

/** Fills a tab until its first data arrives. */
export function PageLoading() {
  return (
    <Box
      sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '300px' }}
    >
      <CircularProgress aria-label="Loading" />
    </Box>
  );
}
