import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';
import { checkSuppressions } from './suppressions.mjs';

export function scriptLinter() {
  return new ESLint({
    cwd: fileURLToPath(new URL('../../', import.meta.url)),
    overrideConfigFile: fileURLToPath(new URL('./eslint.config.mjs', import.meta.url)),
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const linter = scriptLinter();
  const results = await linter.lintFiles(['scripts/**/*.mjs']);
  console.log(await (await linter.loadFormatter('stylish')).format(results));
  const suppressionProblems = checkSuppressions(fileURLToPath(new URL('../../', import.meta.url)));
  for (const problem of suppressionProblems) console.error(problem);
  const lintFailed = results.some((result) => result.errorCount || result.warningCount);
  process.exitCode = lintFailed || suppressionProblems.length ? 1 : 0;
}
