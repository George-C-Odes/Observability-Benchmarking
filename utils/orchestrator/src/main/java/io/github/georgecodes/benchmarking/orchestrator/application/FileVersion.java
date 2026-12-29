package io.github.georgecodes.benchmarking.orchestrator.application;

import io.quarkus.runtime.util.HashUtil;

/**
 * Identifies the content of a workspace file, so that an update can tell whether the file changed
 * after the client read it.
 */
final class FileVersion {

  /** Utility class. */
  private FileVersion() {}

  /**
   * Computes the version of the given file content.
   *
   * @param content the complete file content
   * @return a value that is equal only for equal content
   */
  static String of(String content) {
    return HashUtil.sha256(content);
  }

  /**
   * Checks whether an update may replace the current content.
   *
   * @param expectedVersion the version that the client read, or {@code null} to skip the check
   * @param currentContent the content that is in the file now
   * @return {@code true} when the file changed after the client read it
   */
  static boolean isStale(String expectedVersion, String currentContent) {
    return expectedVersion != null && !expectedVersion.equals(of(currentContent));
  }
}
