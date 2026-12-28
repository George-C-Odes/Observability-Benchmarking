'use client';

import { Button, Container, Typography } from '@mui/material';

export default function NotFound() {
  return (
    <Container component="main" maxWidth="sm" sx={{ mt: 4 }}>
      <Typography variant="h4" component="h1" gutterBottom>
        Page not found
      </Typography>
      <Typography sx={{ mb: 2 }}>The dashboard has only one page.</Typography>
      <Button variant="contained" href="/">
        Open the dashboard
      </Button>
    </Container>
  );
}
