package io.github.georgecodes.benchmarking.orchestrator.application;

import io.smallrye.config.ConfigMapping;
import java.util.Optional;

/**
 * Strongly typed configuration for orchestrator project paths.
 *
 * <p>Uses SmallRye {@link ConfigMapping} so the optional {@code container-name} property is
 * expressed as an {@link Optional} return type (the intended Java idiom) rather than an {@code
 * Optional} field.
 */
@ConfigMapping(prefix = "orchestrator.project-paths")
public interface ProjectPathsConfig {

  /**
   * Name of the container that the orchestrator runs in. Its mounts tell where the repository is on
   * the host. Empty when the orchestrator runs directly on the host.
   *
   * @return the optional container name
   */
  Optional<String> containerName();

  /**
   * Returns workspace path settings for project-relative resources.
   *
   * @return the nested workspace path configuration
   */
  Workspace workspace();

  /** Nested workspace configuration. */
  interface Workspace {

    /**
     * Returns the workspace root directory.
     *
     * @return the workspace root directory
     */
    String root();

    /**
     * Returns the compose directory containing {@code docker-compose.yml}.
     *
     * @return the compose directory path
     */
    String compose();

    /**
     * Returns the path to the compose {@code .env} file.
     *
     * @return the compose environment file path
     */
    String env();

    /**
     * Returns the path to the benchmark targets file ({@code config/benchmark-targets.txt}).
     *
     * @return the benchmark targets file path
     */
    String benchmarkTargets();
  }
}
