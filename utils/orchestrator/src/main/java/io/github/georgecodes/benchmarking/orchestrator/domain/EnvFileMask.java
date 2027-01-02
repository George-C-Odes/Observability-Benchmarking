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

  /** Characters that Compose skips around a name, including the byte order mark of a file. */
  private static final String BLANK = "[ \\t\\x0B\\f\\x{85}\\x{A0}\\x{FEFF}]";

  /** A line that sets the key, also in a comment. Group 2 is everything after the separator. */
  private static final Pattern KEY_LINE =
      Pattern.compile(
          "^(%1$s*(?:#%1$s*)?(?:export%1$s+)?ORCH_API_KEY%1$s*[:=]%1$s*)(\\S[^\\r\\n]*)"
              .formatted(BLANK),
          Pattern.MULTILINE);

  /** Nothing but stars: the mask, or what is left of it after an incomplete edit. */
  private static final Pattern STARS = Pattern.compile("\\*+");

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
   * <p>If the file has several lines with a key, the masks look the same. A mask is then restored
   * only on an unchanged line, so that an active and a commented key cannot be exchanged.
   *
   * @param submitted content to save, which may contain masks
   * @param current content of the file
   * @return the content to write
   * @throws IllegalArgumentException when a mask was changed or cannot be assigned to a value
   */
  public static String restore(String submitted, String current) {
    List<KeyLine> lines = keyLines(current);
    boolean sameCount = lines.size() == keyLines(submitted).size();
    AtomicInteger position = new AtomicInteger();
    return KEY_LINE
        .matcher(submitted)
        .replaceAll(line -> {
          int index = position.getAndIncrement();
          String prefix = line.group(PREFIX_GROUP);
          String value = line.group(VALUE_GROUP).strip();
          if (!value.contains(MASK) && !STARS.matcher(value).matches()) {
            return Matcher.quoteReplacement(line.group());
          }
          if (!sameCount
              || !MASK.equals(value)
              || lines.size() > 1 && !prefix.equals(lines.get(index).prefix())) {
            throw new IllegalArgumentException(
                "ORCH_API_KEY is hidden. Leave it unchanged, or replace it completely.");
          }
          return Matcher.quoteReplacement(prefix + lines.get(index).value());
        });
  }

  private static List<KeyLine> keyLines(String content) {
    return KEY_LINE
        .matcher(content)
        .results()
        .map(line -> new KeyLine(line.group(PREFIX_GROUP), line.group(VALUE_GROUP)))
        .toList();
  }

  /**
   * A line that sets the key.
   *
   * @param prefix everything before the value
   * @param value the value, with anything that follows it
   */
  private record KeyLine(String prefix, String value) {}
}
