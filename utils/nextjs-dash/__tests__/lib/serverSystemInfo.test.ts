import { describe, expect, it } from 'vitest';
import packageJson from '@/package.json';
import { collectServerSystemInfo } from '@/lib/serverSystemInfo';

describe('collectServerSystemInfo', () => {
  it('reports the running server and the versions it is built with', () => {
    expect(collectServerSystemInfo()).toEqual({
      nodejs: process.version,
      npm: packageJson.packageManager.replace('npm@', ''),
      nextjs: packageJson.dependencies.next,
      react: packageJson.dependencies.react,
      mui: packageJson.dependencies['@mui/material'],
      typescript: packageJson.devDependencies.typescript,
      platform: process.platform,
      arch: process.arch,
    });
  });
});
