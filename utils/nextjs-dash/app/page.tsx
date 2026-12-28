'use client';

import dynamic from 'next/dynamic';
import { Box, CircularProgress } from '@mui/material';

const ClientHome = dynamic(() => import('./components/ClientHome'), {
  ssr: false,
  loading: () => (
    <Box sx={{ display: 'flex', justifyContent: 'center', mt: 8 }}>
      <CircularProgress aria-label="Loading the dashboard" />
    </Box>
  ),
});

export default function Home() {
  return <ClientHome />;
}
