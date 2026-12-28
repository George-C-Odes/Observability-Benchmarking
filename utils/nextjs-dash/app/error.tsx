'use client';

import { Container } from '@mui/material';
import { CrashNotice } from './components/ui/CrashNotice';
import { useLogCrash } from './hooks/useLogCrash';

const TITLE = 'The dashboard crashed';

/** Catches errors outside the tabs, which have their own boundary. */
export default function PageError({ error }: { error: unknown }) {
  useLogCrash('Page', TITLE, error);

  return (
    <Container maxWidth="sm" sx={{ mt: 4 }}>
      <CrashNotice title={TITLE} error={error} />
    </Container>
  );
}
