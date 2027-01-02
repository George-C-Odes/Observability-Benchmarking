/** The version lets the orchestrator refuse to save over a file that has changed since. */
export type Loaded<T> = { data: T; version?: string };

/** A file of the repository that a page edits, for `useEditableFile`. */
export type EditableFile<T, Draft> = {
  /** Completes "Failed to load …" and "Failed to save …". */
  name: string;
  read: () => Promise<Loaded<T>>;
  write: (file: Loaded<T>) => Promise<{ version?: string }>;
  /** What the user edits, as it is before the first edit. */
  toDraft: (data: T) => Draft;
  /**
   * What the page holds after a save, if the file is read back differently from how it was written.
   * The draft can already contain newer edits, which must stay.
   */
  afterSave?: (saved: T, draft: Draft) => { data: T; draft: Draft };
};
