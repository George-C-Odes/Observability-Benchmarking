'use client';

import React, { useState, useCallback, useSyncExternalStore } from 'react';
import {
  Box,
  Container,
  Typography,
  AppBar,
  Toolbar,
  Tabs,
  Tab,
  Paper,
  Select,
  MenuItem,
  FormControl,
  InputLabel,
} from '@mui/material';
import type { SelectChangeEvent } from '@mui/material/Select';
import DashboardIcon from '@mui/icons-material/Dashboard';

import { useDashboardTheme } from '../Providers';
import { themeOptions } from '../theme';
import { LazyTabPanel } from './ui/LazyTabPanel';

const TABS = [
  { label: 'Service Health', load: () => import('./ServiceHealth') },
  { label: 'Script Runner', load: () => import('./ScriptRunner') },
  { label: 'Environment Config', load: () => import('./EnvEditor') },
  { label: 'Benchmark Targets', load: () => import('./BenchmarkTargets') },
  { label: 'Logs', load: () => import('./AppLogs') },
  { label: 'System Info', load: () => import('./SystemInfo') },
  { label: 'Project Hub', load: () => import('./ProjectHub') },
];

/** Reads a saved tab number, or 0 if there is no such tab, which would leave the page empty. */
function toTabIndex(saved: string | null | undefined): number {
  const index = Number(saved);
  return TABS[index] ? index : 0;
}

function getInitialTab(): number {
  if (typeof window === 'undefined') return 0;

  // Prefer the value injected pre-hydration to prevent initial render mismatch.
  const attr = document.documentElement.dataset.dashboardTab;
  if (attr) return toTabIndex(attr);

  try {
    return toTabIndex(localStorage.getItem('dashboardTab'));
  } catch {
    return 0;
  }
}

function useHasMounted(): boolean {
  return useSyncExternalStore(
    () => () => {
      // No-op subscription: we only care about SSR vs client.
    },
    () => true,
    () => false,
  );
}

export default function ClientHome() {
  // Initialize from localStorage in a lazy initializer.
  const [tabValue, setTabValue] = useState<number>(getInitialTab);
  const hasMounted = useHasMounted();
  const { currentTheme, setCurrentTheme } = useDashboardTheme();

  // Track which tabs have been visited so we mount-once and keep-alive.
  const [visitedTabs, setVisitedTabs] = useState<Set<number>>(() => new Set([getInitialTab()]));

  const handleTabChange = useCallback((_event: React.SyntheticEvent, newValue: number) => {
    setTabValue(newValue);
    setVisitedTabs((prev) => {
      if (prev.has(newValue)) return prev;
      const next = new Set(prev);
      next.add(newValue);
      return next;
    });
    try {
      localStorage.setItem('dashboardTab', newValue.toString());
    } catch {
      // ignore
    }
  }, []);

  const handleThemeChange = (event: SelectChangeEvent) => {
    const newTheme = event.target.value;
    const nextTheme = themeOptions.some((t) => t.id === newTheme) ? newTheme : 'dark';
    setCurrentTheme(nextTheme);
  };

  return (
    <>
      <AppBar position="static">
        <Toolbar sx={{ flexWrap: 'wrap', rowGap: 1.5, py: 1.5 }}>
          <DashboardIcon sx={{ mr: 2 }} />
          <Typography variant="h6" component="h1" sx={{ flex: '1 1 200px' }}>
            Observability Benchmarking Dashboard
          </Typography>
          <FormControl sx={{ minWidth: 200 }} size="small">
            <InputLabel id="theme-select-label" sx={{ color: 'white' }}>
              Theme
            </InputLabel>
            {hasMounted ? (
              <Select
                labelId="theme-select-label"
                value={currentTheme}
                label="Theme"
                onChange={handleThemeChange}
                sx={{
                  color: 'white',
                  '.MuiOutlinedInput-notchedOutline': { borderColor: 'rgba(255, 255, 255, 0.23)' },
                }}
              >
                {themeOptions.map((theme) => (
                  <MenuItem key={theme.id} value={theme.id}>
                    {theme.name}
                  </MenuItem>
                ))}
              </Select>
            ) : (
              // Avoid SSR/CSR text mismatch by not rendering a theme name until mounted.
              <Select
                labelId="theme-select-label"
                value=""
                label="Theme"
                disabled
                sx={{
                  color: 'white',
                  '.MuiOutlinedInput-notchedOutline': { borderColor: 'rgba(255, 255, 255, 0.23)' },
                }}
              >
                <MenuItem value="">Loading…</MenuItem>
              </Select>
            )}
          </FormControl>
        </Toolbar>
      </AppBar>

      <Container component="main" maxWidth="xl" sx={{ mt: 4, mb: 4 }}>
        <Paper elevation={3}>
          <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
            <Tabs
              value={tabValue}
              onChange={handleTabChange}
              aria-label="dashboard tabs"
              variant="scrollable"
              scrollButtons="auto"
              allowScrollButtonsMobile
            >
              {TABS.map(({ label }, index) => (
                <Tab key={label} id={`tab-${index}`} label={label} />
              ))}
            </Tabs>
          </Box>

          {TABS.map(({ label, load }, index) => (
            <LazyTabPanel
              key={label}
              label={label}
              load={load}
              index={index}
              active={tabValue === index}
              visited={visitedTabs.has(index)}
            />
          ))}
        </Paper>
      </Container>
    </>
  );
}
