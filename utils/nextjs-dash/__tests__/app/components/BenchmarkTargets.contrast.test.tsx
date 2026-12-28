import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Paper } from '@mui/material';
import { ThemeProvider } from '@mui/material/styles';
import { afterEach, expect, it, vi } from 'vitest';
import BenchmarkTargets from '@/app/components/BenchmarkTargets';
import { createCustomTheme } from '@/app/theme';

vi.mock(
  '@/app/components/ui/InwardPulse',
  async () => (await import('@/__tests__/_helpers/componentModuleMocks')).INWARD_PULSE_MODULE_MOCK,
);

afterEach(cleanup);

type Rgb = [number, number, number];

/** Reads a computed color, laid over the background where it is translucent. */
function toRgb(color: string, background: Rgb): Rgb {
  const [r, g, b, alpha = 1] = color.match(/[\d.]+/g)!.map(Number);
  const mix = (top: number, below: number) => top * alpha + below * (1 - alpha);
  return [mix(r, background[0]), mix(g, background[1]), mix(b, background[2])];
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const CHIPS = [
  ...['All', 'JVM', 'Native', 'Platform', 'Virtual', 'Reactive'],
  ...['Java', 'Go', 'Python', 'Spring', 'Quarkus', 'Micronaut', 'Helidon', 'Spark', 'Javalin'],
  ...['Dropwizard', 'Vert.x', 'Pekko', 'Django', 'micronaut-jvm / virtual', 'go / virtual'],
];

it.each([
  ['dark', 'None'],
  ['dark', 'All'],
  ['light', 'None'],
  ['light', 'All'],
])('keeps the chips readable on the %s theme with "%s" selected', async (theme, filter) => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ urls: [] }));
  render(
    <ThemeProvider theme={createCustomTheme(theme)}>
      <Paper>
        <BenchmarkTargets />
      </Paper>
    </ThemeProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: filter }));
  for (const name of CHIPS) {
    const chip = screen.getByRole('button', { name });
    const paper = getComputedStyle(chip.closest('.MuiPaper-root')!).backgroundColor;
    const style = getComputedStyle(chip);
    const background = toRgb(style.backgroundColor, toRgb(paper, [0, 0, 0]));
    const ratio = contrast(toRgb(style.color, background), background);
    expect(ratio, `${name}: ${style.color} on ${background.join()}`).toBeGreaterThanOrEqual(4.5);
  }
});
