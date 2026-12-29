'use client';

import { Chip } from '@mui/material';
import type { Theme } from '@mui/material/styles';
import { textColorOn } from '@/app/contrast';
import type { ThemeColor } from '@/lib/benchmarkTargets';

/**
 * The badge color fills the chip only when it is on. Otherwise it is just the border, because as
 * text many badge colors are unreadable on one theme or another.
 */
function chipSx(on: boolean, badgeHex: string | undefined, color: ThemeColor) {
  return (theme: Theme) => {
    const focusRing = { outline: '2px solid', outlineColor: 'text.primary', outlineOffset: '2px' };
    if (!on) {
      return {
        color: 'text.secondary',
        ...(badgeHex && { borderColor: badgeHex }),
        '&.Mui-focusVisible': focusRing,
      };
    }
    const badge = badgeHex ?? theme.palette[color].main;
    const fill = { backgroundColor: badge };
    return {
      ...fill,
      color: textColorOn(badge),
      // MUI would change the background here, which the text color was not chosen for.
      '&:hover': fill,
      '&.Mui-focusVisible': { ...fill, ...focusRing },
    };
  };
}

type ToggleChipProps = {
  label: string;
  /** `mixed` for a chip that stands for several targets, some of which are on. */
  pressed: boolean | 'mixed';
  onToggle: () => void;
  badgeHex?: string;
  /** Used only without a `badgeHex`. */
  color?: ThemeColor;
  size?: 'small' | 'medium';
};

/** A chip that can be switched on and off. */
export function ToggleChip({
  label,
  pressed,
  onToggle,
  badgeHex,
  color = 'primary',
  size,
  // A tooltip around the chip passes its own props.
  ...props
}: ToggleChipProps) {
  const on = pressed === true;
  return (
    <Chip
      {...props}
      label={label}
      size={size}
      variant={on ? 'filled' : 'outlined'}
      onClick={onToggle}
      aria-pressed={pressed}
      sx={chipSx(on, badgeHex, color)}
    />
  );
}
