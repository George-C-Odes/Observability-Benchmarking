'use client';

import {
  Alert,
  Box,
  Chip,
  Divider,
  Paper,
  Stack,
  Tooltip,
  Typography,
  type StackProps,
} from '@mui/material';
import SaveIcon from '@mui/icons-material/Save';
import TrackChangesIcon from '@mui/icons-material/TrackChanges';
import {
  availableUrls,
  BUILT_IN_GROUPS,
  describeTarget,
  QUICK_FILTER_ROWS,
  selectedUrls,
  TARGETS_FILE,
  toggleTargets,
  urlsMatching,
  type QuickFilter,
  type TargetGroup,
  type TargetSelection,
} from '@/lib/benchmarkTargets';
import { ToggleChip } from '@/app/components/benchmark-targets/ToggleChip';
import { BusyButton } from '@/app/components/ui/BusyButton';
import { InwardPulse } from '@/app/components/ui/InwardPulse';
import { PageLoading } from '@/app/components/ui/PageLoading';
import { ReloadFileButton } from '@/app/components/ui/ReloadFileButton';
import { useEditableFile } from '@/app/hooks/useEditableFile';
import { useTimedPulse } from '@/app/hooks/useTimedPulse';

const NOTHING_LOADED: TargetSelection = { selected: new Set(), customUrls: [] };

function ChipRow(props: StackProps) {
  return (
    <Stack
      direction="row"
      spacing={0.75}
      useFlexGap
      sx={{ alignItems: 'center', flexWrap: 'wrap' }}
      {...props}
    />
  );
}

export default function BenchmarkTargets() {
  const { saved, draft, setDraft, loading, reloading, saving, message, ...file } =
    useEditableFile(TARGETS_FILE);
  const savePulseOn = useTimedPulse(saving, 800);

  if (loading) return <PageLoading />;

  const selection = draft ?? NOTHING_LOADED;
  const { selected, customUrls } = selection;
  const available = availableUrls(selection);
  const urls = selectedUrls(selection);
  const savedUrls = new Set(saved);
  const dirty = urls.length !== savedUrls.size || urls.some((url) => !savedUrls.has(url));

  const select = (next: readonly string[]) =>
    setDraft((current) => ({ ...current, selected: new Set(next) }));

  const toggle = (targets: readonly string[]) =>
    setDraft((current) => toggleTargets(current, targets));

  const renderTargets = (targets: readonly string[]) => (
    <ChipRow>
      {targets.map((url) => (
        <Tooltip key={url} title={url} describeChild arrow enterDelay={400}>
          <ToggleChip
            {...describeTarget(url)}
            pressed={selected.has(url)}
            onToggle={() => toggle([url])}
          />
        </Tooltip>
      ))}
    </ChipRow>
  );

  const renderFilter = (filter: QuickFilter) => {
    const matching = urlsMatching(filter);
    const count = matching.filter((url) => selected.has(url)).length;
    return (
      <ToggleChip
        key={filter.label}
        label={filter.label}
        size="small"
        pressed={count === matching.length || (count > 0 && 'mixed')}
        onToggle={() => toggle(matching)}
        badgeHex={filter.badgeHex}
        color={filter.color}
      />
    );
  };

  const groups: readonly TargetGroup[] =
    customUrls.length > 0
      ? [...BUILT_IN_GROUPS, { label: 'custom', urls: customUrls }]
      : BUILT_IN_GROUPS;

  return (
    <Box>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 2 }}>
        <TrackChangesIcon color="primary" />
        <Typography variant="h5" sx={{ fontWeight: 600 }}>
          Benchmark Targets
        </Typography>
        <Typography variant="body2" color="textSecondary" sx={{ ml: 1 }}>
          {urls.length} / {available.length} selected
        </Typography>
      </Stack>

      <Typography variant="body2" color="textSecondary" sx={{ mb: 2 }}>
        Select which service endpoints to include in the benchmark run. Changes are saved to{' '}
        <code>config/benchmark-targets.txt</code> and take effect on the next wrk2 run.
      </Typography>

      {message && (
        <Alert severity={message.type} sx={{ mb: 2 }} onClose={file.dismissMessage}>
          {message.text}
        </Alert>
      )}

      <Paper variant="outlined" sx={{ p: 1.5, mb: 3 }} inert={reloading}>
        <Typography variant="caption" color="textSecondary" sx={{ mb: 1, display: 'block' }}>
          Quick filters (toggle groups)
        </Typography>
        <Stack spacing={0.75}>
          {QUICK_FILTER_ROWS.map(({ label, filters }, row) => (
            <ChipRow key={label}>
              <Typography
                variant="caption"
                color="textSecondary"
                sx={{ minWidth: 80, fontWeight: 600, flexShrink: 0 }}
              >
                {label}
              </Typography>
              {/* These two are commands, not toggles. */}
              {row === 0 && (
                <>
                  <Chip
                    label="All"
                    size="small"
                    color={urls.length === available.length ? 'primary' : 'default'}
                    variant={urls.length === available.length ? 'filled' : 'outlined'}
                    onClick={() => select(available)}
                  />
                  <Chip label="None" size="small" variant="outlined" onClick={() => select([])} />
                </>
              )}
              {filters.map(renderFilter)}
            </ChipRow>
          ))}
        </Stack>
      </Paper>

      <Stack spacing={2} sx={{ mb: 3 }} inert={reloading}>
        {groups.map((group) => (
          <Box key={group.label}>
            <Typography
              variant="subtitle2"
              color="textSecondary"
              sx={{ mb: 0.75, textTransform: 'capitalize', fontWeight: 600, letterSpacing: 0.5 }}
            >
              {group.label}
            </Typography>
            {group.subgroups ? (
              <Stack
                spacing={1.25}
                sx={{ pl: 1.5, borderLeft: '2px solid', borderColor: 'divider' }}
              >
                {group.subgroups.map((subgroup) => (
                  <Box key={subgroup.label}>
                    <Typography
                      variant="caption"
                      color="textSecondary"
                      sx={{ mb: 0.5, display: 'block', fontWeight: 600, letterSpacing: 0.5 }}
                    >
                      {subgroup.label}
                    </Typography>
                    {renderTargets(subgroup.urls)}
                  </Box>
                ))}
              </Stack>
            ) : (
              renderTargets(group.urls)
            )}
          </Box>
        ))}
      </Stack>

      <Divider sx={{ mb: 2 }} />

      <Stack direction="row" spacing={2}>
        <Box sx={{ position: 'relative', display: 'inline-flex' }}>
          <InwardPulse
            active={savePulseOn}
            color="#1976d2"
            inset={8}
            borderRadius={8}
            durationMs={800}
          />
          <BusyButton
            variant="contained"
            startIcon={<SaveIcon />}
            busy={saving}
            blocked={!draft || !dirty}
            onClick={() => void file.save(urls, `Saved ${urls.length} benchmark target(s)`)}
            disabled={reloading}
          >
            {saving ? 'Saving…' : dirty || !draft ? 'Save Changes' : 'Saved'}
          </BusyButton>
        </Box>
        <ReloadFileButton
          busy={reloading}
          disabled={saving}
          dirty={dirty}
          onReload={() => void file.reload()}
        />
      </Stack>
    </Box>
  );
}
