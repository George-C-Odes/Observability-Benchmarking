import type { EditableFile } from './editableFile';
import { fetchJson } from './fetchJson';

export type EnvVariable = {
  key: string;
  value: string;
  /** The comment line above it. */
  comment: string;
  /** Where the variable is in the file. */
  line: number;
};

/** Stands for a value that the orchestrator hides, and keeps if it is saved unchanged. */
export const HIDDEN_VALUE = '********';

/**
 * The names whose value the orchestrator hides. It must accept every form that `EnvFileMask` of the
 * orchestrator accepts. `\s` contains all blanks that Compose skips, except U+0085.
 */
const HIDDEN_KEY = /^[\s\u0085]*(?:export[\s\u0085]+)?ORCH_API_KEY[\s\u0085]*$/;

/** Reads the variables of a file in the "KEY: VALUE" format that this project uses. */
export function parseEnvContent(content: string): EnvVariable[] {
  const variables: EnvVariable[] = [];
  let comment = '';
  content.split('\n').forEach((text, line) => {
    const trimmed = text.trim();
    if (trimmed.startsWith('#')) {
      comment = trimmed.slice(1).trim();
      return;
    }
    const colon = trimmed.indexOf(':');
    if (colon >= 0) {
      const key = trimmed.slice(0, colon).trim();
      variables.push({ key, value: trimmed.slice(colon + 1).trim(), comment, line });
      comment = '';
    } else if (!trimmed) {
      comment = '';
    }
  });
  return variables;
}

/** Writes the edited variables into the file. Every other line stays exactly as it is. */
export function applyEnvVariables(content: string, variables: EnvVariable[]): string {
  const lines = content.split('\n');
  for (const { line, value: oldValue } of parseEnvContent(content)) {
    const edited = variables.find((variable) => variable.line === line);
    if (!edited || edited.value === oldValue) continue;
    const lineEnd = lines[line].endsWith('\r') ? '\r' : '';
    lines[line] = `${edited.key}: ${edited.value}${lineEnd}`;
  }
  return lines.join('\n');
}

/**
 * Hides a key that was just saved, as the orchestrator does when the file is read. If the page kept
 * the key, a later save of another setting would write it over a key that was changed elsewhere.
 */
function hideSavedKey(saved: string, draft: EnvVariable[]) {
  const savedKeys = parseEnvContent(saved).filter(
    ({ key, value }) => HIDDEN_KEY.test(key) && value,
  );
  const hidden = savedKeys.map((variable) => ({ ...variable, value: HIDDEN_VALUE }));
  const isSaved = ({ line, value }: EnvVariable) =>
    savedKeys.some((variable) => variable.line === line && variable.value === value.trim());
  return {
    data: applyEnvVariables(saved, hidden),
    draft: draft.map((variable) =>
      isSaved(variable) ? { ...variable, value: HIDDEN_VALUE } : variable,
    ),
  };
}

export const ENV_FILE: EditableFile<string, EnvVariable[]> = {
  name: 'environment file',
  async read() {
    const { content, version } = await fetchJson<{ content?: unknown; version?: string }>(
      '/api/env',
    );
    return { data: typeof content === 'string' ? content : '', version };
  },
  write: ({ data, version }) =>
    fetchJson('/api/env', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: data, version }),
    }),
  toDraft: parseEnvContent,
  afterSave: hideSavedKey,
};
