package io.github.georgecodes.benchmarking.orchestrator.application;

import java.util.Optional;

/** Paths of a workspace in its usual layout, with or without a container around it. */
public record TestProjectPaths(String root, Optional<String> containerName)
    implements ProjectPathsConfig, ProjectPathsConfig.Workspace {

  /** An orchestrator that runs directly on the host. */
  public static TestProjectPaths onHost(String root) {
    return new TestProjectPaths(root, Optional.empty());
  }

  @Override
  public Workspace workspace() {
    return this;
  }

  @Override
  public String compose() {
    return root + "/compose";
  }

  @Override
  public String env() {
    return root + "/compose/.env";
  }

  @Override
  public String benchmarkTargets() {
    return root + "/config/benchmark-targets.txt";
  }
}
