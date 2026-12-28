package io.github.georgecodes.benchmarking.orchestrator.domain;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.List;
import org.junit.jupiter.api.Test;

class BenchmarkTargetsFileTest {

  private static final String FILE =
      """
      # How this file works

      # Java
      http://a
      http://b

      # Go, needs a warm-up
      http://c
      # the end
      """;

  @Test
  void readsOnlyTheUrls() {
    assertEquals(
        List.of("http://a", "http://b"),
        BenchmarkTargetsFile.urls("# x\n\n  http://a  \r\n  # http://off\nhttp://b"));
  }

  @Test
  void savingTheSameUrlsKeepsTheFile() {
    assertEquals(FILE, update(FILE, "http://a", "http://b", "http://c"));
  }

  @Test
  void removingUrlsKeepsEveryComment() {
    assertEquals(FILE.replace("http://a\n", ""), update(FILE, "http://b", "http://c"));
    assertEquals(FILE.replace("http://c\n", ""), update(FILE, "http://a", "http://b"));
    assertEquals(FILE.replaceAll("http://.\n", ""), update(FILE));
  }

  @Test
  void addsUrlBelowTheOneItFollows() {
    assertEquals(
        FILE.replace("http://b\n", "http://b\nhttp://new\n"),
        update(FILE, "http://a", "http://b", "http://new", "http://c"));
    assertEquals(
        FILE.replace("http://a\n", "http://new\nhttp://a\n"),
        update(FILE, "http://new", "http://a", "http://b", "http://c"));
  }

  @Test
  void movedUrlTakesItsCommentAlongButTheHeaderStaysOnTop() {
    assertEquals(
        "# header\n# about b\nhttp://b\nhttp://a\n",
        update("# header\nhttp://a\n# about b\nhttp://b\n", "http://b", "http://a"));
  }

  @Test
  void repeatedUrlsLoseNoComment() {
    String repeated = "http://a\n# one\nhttp://a\n# two\nhttp://b\n";
    assertEquals("http://a\n# one\n# two\nhttp://b\n", update(repeated, "http://a", "http://b"));
    assertEquals("http://a\nhttp://a\n", update("http://a\n", "http://a", "http://a"));
  }

  @Test
  void addsUrlsToFileWithoutAny() {
    assertEquals("# only comments\nhttp://a\n", update("# only comments", "http://a"));
    assertEquals("http://a\n", update("", "http://a"));
  }

  private static String update(String content, String... urls) {
    String updated = BenchmarkTargetsFile.withUrls(content, List.of(urls));
    assertEquals(List.of(urls), BenchmarkTargetsFile.urls(updated), "run order");
    return updated;
  }
}
