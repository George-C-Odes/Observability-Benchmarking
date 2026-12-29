package io.github.georgecodes.benchmarking.orchestrator.application;

import io.github.georgecodes.benchmarking.orchestrator.application.job.CommandRunner;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import java.io.IOException;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeoutException;

/**
 * Provides the environment variables for Docker commands.
 *
 * <p>The Compose files mount folders of the repository. Compose resolves relative paths where it
 * runs, but Docker looks them up on the host. In a container, Compose commands therefore get the
 * repository's path on the host as {@code HOST_REPO}, taken from this container's own mount.
 */
@ApplicationScoped
public class CommandEnvironment {

  /** Variable that the Compose files use for the repository's path on the host. */
  static final String HOST_REPO_ENV = "HOST_REPO";

  /** Compose CLI environment variable that enables Docker-based builds. */
  static final String COMPOSE_DOCKER_CLI_BUILD_ENV = "COMPOSE_DOCKER_CLI_BUILD";

  /** Environment defaults that enable Docker BuildKit for build jobs. */
  private static final Map<String, String> BUILD_DEFAULTS =
      Map.of("DOCKER_BUILDKIT", "1", COMPOSE_DOCKER_CLI_BUILD_ENV, "1");

  /** Output stream of the lookup that has its result. */
  private static final String STDOUT = "stdout";

  /** Output stream of the lookup that has its errors. */
  private static final String STDERR = "stderr";

  /** Start of the message when the path is unknown. */
  private static final String LOOKUP_FAILED = "Can't find the repository's path on the host: ";

  /** Prints the target and source of each mount, separated by a tab. */
  private static final String MOUNTS_FORMAT =
      "{{range .Mounts}}{{printf \"%s\\t%s\\n\" .Destination .Source}}{{end}}";

  /** Strongly typed project-path configuration. */
  private final ProjectPathsConfig paths;

  /** Runs the lookup. */
  private final CommandRunner commandRunner;

  /**
   * The repository's path on the host, once known. It can't change while the container lives. Only
   * the job thread uses it.
   */
  private String hostRepo;

  /**
   * Creates the provider.
   *
   * @param paths strongly typed project-path configuration
   * @param commandRunner runner used to look up this container's mounts
   */
  @Inject
  public CommandEnvironment(ProjectPathsConfig paths, CommandRunner commandRunner) {
    this.paths = paths;
    this.commandRunner = commandRunner;
  }

  /**
   * Returns the variables to add to the environment of a command.
   *
   * @param command the validated command
   * @return variable names and values
   * @throws IOException if the lookup cannot be started
   * @throws InterruptedException if the waiting thread is interrupted
   * @throws ExecutionException if the lookup's output cannot be read
   * @throws TimeoutException if the lookup's output does not end
   * @throws IllegalStateException if the repository's path on the host cannot be found
   */
  Map<String, String> forCommand(CommandPolicy.ValidatedCommand command)
      throws IOException, InterruptedException, ExecutionException, TimeoutException {
    Map<String, String> variables = new HashMap<>(BUILD_DEFAULTS);
    Optional<String> container = paths.containerName();
    if (container.isPresent() && isCompose(command)) {
      if (hostRepo == null) {
        hostRepo = findHostRepo(container.get());
      }
      variables.put(HOST_REPO_ENV, hostRepo);
    }
    return variables;
  }

  private static boolean isCompose(CommandPolicy.ValidatedCommand command) {
    return command.argv().size() > 1 && "compose".equals(command.argv().get(1));
  }

  private String findHostRepo(String container)
      throws IOException, InterruptedException, ExecutionException, TimeoutException {
    var output = new ConcurrentLinkedQueue<String>();
    var errors = new ConcurrentLinkedQueue<String>();
    var result =
        commandRunner.run(
            List.of(
                "docker", "inspect", "--type", "container", "--format", MOUNTS_FORMAT, container),
            paths.workspace().root(),
            Map.of(),
            event -> {
              if (STDOUT.equals(event.stream())) {
                output.add(event.message());
              } else if (STDERR.equals(event.stream())) {
                errors.add(event.message());
              }
            });
    if (result.exitCode() != 0) {
      throw new IllegalStateException(
          LOOKUP_FAILED + "docker inspect failed: " + String.join(" ", errors));
    }

    String prefix = paths.workspace().compose() + "\t";
    return output.stream()
        .filter(line -> line.startsWith(prefix))
        .map(line -> line.substring(prefix.length()).strip())
        .flatMap(source -> parentOfComposeFolder(source).stream())
        .findFirst()
        .orElseThrow(() ->
            new IllegalStateException(
                LOOKUP_FAILED
                    + "container '"
                    + container
                    + "' has no usable mount for "
                    + paths.workspace().compose()
                    + ". Start the orchestrator with Docker Compose."));
  }

  /** Accepts both separators: Docker Desktop reports Windows paths, whatever runs this. */
  private static Optional<String> parentOfComposeFolder(String source) {
    int separator = Math.max(source.lastIndexOf('/'), source.lastIndexOf('\\'));
    return separator > 0 && "compose".equals(source.substring(separator + 1))
        ? Optional.of(source.substring(0, separator))
        : Optional.empty();
  }
}
