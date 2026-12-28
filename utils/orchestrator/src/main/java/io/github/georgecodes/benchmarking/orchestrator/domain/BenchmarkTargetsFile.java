package io.github.georgecodes.benchmarking.orchestrator.domain;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The text format of the benchmark targets file: one URL per line, in run order. Blank lines and
 * lines that start with {@code #} are comments.
 */
public final class BenchmarkTargetsFile {

  /** Utility class. */
  private BenchmarkTargetsFile() {}

  /**
   * Lists the URLs in the file.
   *
   * @param content the complete file content
   * @return the URLs in file order
   */
  public static List<String> urls(String content) {
    return content.lines().filter(line -> !isComment(line)).map(String::trim).toList();
  }

  /**
   * Replaces the URLs in the file and keeps every comment. The comments above the first URL stay on
   * top. Any other comment stays above the URL that it precedes, or above the next remaining one
   * when that URL is removed.
   *
   * @param content the complete current file content
   * @param urls the new URLs, in the order in which they are written
   * @return the complete new file content
   */
  public static String withUrls(String content, List<String> urls) {
    List<String> lines = content.lines().toList();
    List<String> header = lines.stream().takeWhile(BenchmarkTargetsFile::isComment).toList();

    Set<String> wanted = new HashSet<>(urls);
    Map<String, List<String>> commentsAbove = new HashMap<>();
    List<String> pending = new ArrayList<>();
    for (String line : lines.subList(header.size(), lines.size())) {
      String url = line.trim();
      if (isComment(line)) {
        pending.add(line);
      } else if (wanted.contains(url) && !commentsAbove.containsKey(url)) {
        commentsAbove.put(url, List.copyOf(pending));
        pending.clear();
      }
    }

    List<String> result = new ArrayList<>(header);
    for (String url : urls) {
      List<String> comments = commentsAbove.remove(url);
      if (comments != null) {
        result.addAll(comments);
      }
      result.add(url);
    }
    result.addAll(pending);
    return String.join("\n", result) + "\n";
  }

  /**
   * Checks whether a line holds no URL.
   *
   * @param line the line to check
   * @return {@code true} for blank lines and comments
   */
  private static boolean isComment(String line) {
    return line.isBlank() || line.trim().startsWith("#");
  }
}
