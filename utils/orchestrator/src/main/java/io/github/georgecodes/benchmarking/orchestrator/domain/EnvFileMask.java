package io.github.georgecodes.benchmarking.orchestrator.domain;

import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Hides the orchestrator's API key in the content of the environment file, and puts it back when
 * the content is saved.
 *
 * <p>The dashboard shows the file in a browser, which must not receive the key.
 */
public final class EnvFileMask {

  /** Text that stands for the hidden value. The dashboard knows it too. */
  public static final String MASK = "********";

  /** A line that sets the key, also in a comment. Group 2 is everything after the separator. */
  private static final Pattern KEY_LINE =
      Pattern.compile(
          "^([ \\t]*(?:#[ \\t]*)?(?:export[ \\t]+)?ORCH_API_KEY[ \\t]*[:=][ \\t]*)(\\S[^\\r\\n]*)",
          Pattern.MULTILINE);

  /** Group of the part before the value. */
  private static final int PREFIX_GROUP = 1;

  /** Group of the value. */
  private static final int VALUE_GROUP = 2;

  /** Utility class. */
  private EnvFileMask() {}

  /**
   * Hides the value of the key.
   *
   * @param content content of the file
   * @return the content with the mask in place of each value
   */
  public static String hide(String content) {
    return KEY_LINE
        .matcher(content)
        .replaceAll(line -> Matcher.quoteReplacement(line.group(PREFIX_GROUP) + MASK));
  }

  /**
   * Replaces each mask with the value that the file has now.
   *
   * @param submitted content to save, which may contain masks
   * @param current content of the file
   * @return the content to write
   * @throws IllegalArgumentException when a mask was changed or cannot be assigned to a value
   */
  public static String restore(String submitted, String current) {
    if (!submitted.contains(MASK)) {
      return submitted;
    }
    List<String> values = values(current);
    boolean sameLines = values.size() == values(submitted).size();
    AtomicInteger position = new AtomicInteger();
    return KEY_LINE
        .matcher(submitted)
        .replaceAll(line -> {
          int index = position.getAndIncrement();
          String value = line.group(VALUE_GROUP);
          if (!value.contains(MASK)) {
            return Matcher.quoteReplacement(line.group());
          }
          if (!sameLines || !MASK.equals(value.strip())) {
            throw new IllegalArgumentException(
                "ORCH_API_KEY is hidden. Leave it unchanged, or replace it completely.");
          }
          return Matcher.quoteReplacement(line.group(PREFIX_GROUP) + values.get(index));
        });
  }

  private static List<String> values(String content) {
    return KEY_LINE.matcher(content).results().map(line -> line.group(VALUE_GROUP)).toList();
  }
}
