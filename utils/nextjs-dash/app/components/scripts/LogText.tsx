const LINES_PER_BLOCK = 100;

/**
 * Shows log lines as text, split into blocks by line number. Adding a line at the end or dropping
 * one from the start then changes one block, so the browser doesn't lay out the whole log again.
 */
export function LogText({ lines, firstLineNumber }: { lines: string[]; firstLineNumber: number }) {
  const blocks: { id: number; text: string }[] = [];
  let start = 0;
  while (start < lines.length) {
    const id = Math.floor((firstLineNumber + start) / LINES_PER_BLOCK);
    const end = Math.min((id + 1) * LINES_PER_BLOCK - firstLineNumber, lines.length);
    const text = lines.slice(start, end).join('\n');
    // The line break keeps an empty last line of a block visible.
    blocks.push({ id, text: end < lines.length ? `${text}\n` : text });
    start = end;
  }

  return blocks.map(({ id, text }) => <div key={id}>{text}</div>);
}
