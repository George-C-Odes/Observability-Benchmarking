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
};
