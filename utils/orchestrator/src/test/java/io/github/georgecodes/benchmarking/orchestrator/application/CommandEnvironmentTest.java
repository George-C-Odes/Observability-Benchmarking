package io.github.georgecodes.benchmarking.orchestrator.application;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.github.georgecodes.benchmarking.orchestrator.application.job.CommandRunner;
import io.github.georgecodes.benchmarking.orchestrator.application.job.JobEvent;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

class CommandEnvironmentTest {

  private static final Map<String, String> BUILD_DEFAULTS =
      Map.of("DOCKER_BUILDKIT", "1", CommandEnvironment.COMPOSE_DOCKER_CLI_BUILD_ENV, "1");

  /** Looks like a mount, so that a test fails if errors are read as output. */
  private static final String LOOKUP_ERROR = "/workspace/compose\t/from/stderr/compose";

  private final List<List<String>> lookups = new ArrayList<>();

  @ParameterizedTest
  @CsvSource({
    "/home/me/repo/compose, /home/me/repo",
    "C:\\Users\\me\\my repo\\compose, C:\\Users\\me\\my repo",
    "C:/repo/compose, C:/repo",
    "/run/desktop/mnt/host/c/repo/compose, /run/desktop/mnt/host/c/repo",
  })
  void composeCommandsGetTheRepositoryPathOnTheHost(String mountSource, String expected)
      throws Exception {
    CommandEnvironment environment =
        inContainer(0, "/workspace/config\t/other/compose", "/workspace/compose\t" + mountSource);

    Map<String, String> variables = environment.forCommand(command("docker", "compose", "ps"));

    assertEquals(expected, variables.get(CommandEnvironment.HOST_REPO_ENV));
    assertEquals("1", variables.get("DOCKER_BUILDKIT"));
    List<String> lookup = lookups.getFirst();
    assertEquals(List.of("docker", "inspect"), lookup.subList(0, 2));
    assertEquals("orchestrator", lookup.getLast());
  }

  @Test
  void thePathIsLookedUpOnce() throws Exception {
    CommandEnvironment environment = inContainer(0, "/workspace/compose\t/repo/compose");

    environment.forCommand(command("docker", "compose", "ps"));
    environment.forCommand(command("docker", "compose", "up"));

    assertEquals(1, lookups.size());
  }

  @Test
  void otherCommandsNeedNoLookup() throws Exception {
    CommandEnvironment environment = inContainer(1);

    assertEquals(BUILD_DEFAULTS, environment.forCommand(command("docker", "ps")));
    assertEquals(BUILD_DEFAULTS, environment.forCommand(command("docker", "buildx", "build")));
    assertTrue(lookups.isEmpty());
  }

  @Test
  void onTheHostTheRelativePathsOfTheComposeFilesWork() throws Exception {
    CommandEnvironment environment =
        new CommandEnvironment(TestProjectPaths.onHost("/repo"), runner(1));

    assertEquals(BUILD_DEFAULTS, environment.forCommand(command("docker", "compose", "up")));
    assertTrue(lookups.isEmpty());
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "",
        "/workspace/config\t/repo/config",
        "/workspace/compose\t",
        "/workspace/compose\t/repo/other",
        "/workspace/compose\tcompose",
        "/workspace/compose-old\t/repo/compose",
      })
  void withoutUsableMountTheCommandDoesNotRun(String output) {
    CommandEnvironment environment = inContainer(0, output);

    var failure =
        assertThrows(
            IllegalStateException.class,
            () -> environment.forCommand(command("docker", "compose", "up")));

    assertTrue(failure.getMessage().contains("Can't find the repository's path on the host"));
  }

  @Test
  void aFailedLookupIsRepeatedForTheNextCommand() {
    CommandEnvironment environment = inContainer(1, "/workspace/compose\t/repo/compose");

    for (int attempt = 1; attempt <= 2; attempt++) {
      var failure =
          assertThrows(
              IllegalStateException.class,
              () -> environment.forCommand(command("docker", "compose", "up")));
      assertTrue(failure.getMessage().endsWith("docker inspect failed: " + LOOKUP_ERROR));
      assertEquals(attempt, lookups.size());
    }
  }

  private static CommandPolicy.ValidatedCommand command(String... argv) {
    return new CommandPolicy.ValidatedCommand(List.of(argv), "/workspace", "/workspace/compose");
  }

  private CommandEnvironment inContainer(int exitCode, String... mounts) {
    return new CommandEnvironment(
        new TestProjectPaths("/workspace", Optional.of("orchestrator")), runner(exitCode, mounts));
  }

  private CommandRunner runner(int exitCode, String... lines) {
    return (argv, workspace, variables, sink) -> {
      lookups.add(argv);
      sink.emit(JobEvent.status("EXEC docker inspect"));
      sink.emit(JobEvent.log("stderr", LOOKUP_ERROR));
      for (String line : lines) {
        sink.emit(JobEvent.log("stdout", line));
      }
      return new CommandRunner.ExecutionResult(exitCode, Instant.EPOCH);
    };
  }
}
