package io.github.georgecodes.benchmarking.orchestrator.application;

import io.github.georgecodes.benchmarking.orchestrator.application.CommandRule.ValueKind;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import java.util.List;
import java.util.Map;

/**
 * Validates {@code docker buildx} commands accepted by the orchestrator.
 *
 * <p>Builds read from the workspace and load their result into the local Docker engine. Options
 * that write files, push images, or pass secrets, privileges, or other sources to a build are not
 * allowed. {@code bake} and {@code create} are not allowed either, because a file or a remote
 * endpoint determines their effect.
 */
@ApplicationScoped
public final class BuildxCommandValidator implements CommandGroupValidator {

  /** Docker Buildx command group. */
  private static final String BUILDX_COMMAND = "buildx";

  /** Minimum token count for {@code docker buildx <subcommand>}. */
  private static final int MIN_BUILDX_TOKENS = 3;

  /** Index where buildx global options or the subcommand begin. */
  private static final int BUILDX_TOKEN_START_INDEX = 2;

  /** Options that Buildx accepts before and after the subcommand. */
  private static final CommandRule GLOBAL_OPTIONS =
      withGlobalOptions(CommandRule.withoutArguments());

  /** Allowed subcommands with their options and arguments. */
  private static final Map<String, CommandRule> SUBCOMMANDS =
      Map.of(
          "build",
          withGlobalOptions(CommandRule.withArguments(ValueKind.PATH, 1, 1))
              .allow(ValueKind.PATH, "-f", "--file")
              .allow(ValueKind.BUILD_ARGUMENT, "--build-arg")
              .allow(
                  ValueKind.TEXT,
                  "-t",
                  "--tag",
                  "--target",
                  "--label",
                  "--platform",
                  "--progress",
                  "--no-cache-filter")
              .allow(ValueKind.NONE, "--load", "--no-cache", "--pull", "--check", "-q", "--quiet"),
          "ls",
          withGlobalOptions(CommandRule.withoutArguments())
              .allow(ValueKind.TEXT, "--format")
              .allow(ValueKind.NONE, "--no-trunc"),
          "inspect",
          withGlobalOptions(CommandRule.withArguments(ValueKind.NAME, 0, 1))
              .allow(ValueKind.NONE, "--bootstrap"),
          "use",
          withGlobalOptions(CommandRule.withArguments(ValueKind.NAME, 1, 1))
              .allow(ValueKind.NONE, "--default", "--global"),
          "rm",
          withGlobalOptions(CommandRule.withArguments(ValueKind.NAME, 0, Integer.MAX_VALUE))
              .allow(
                  ValueKind.NONE,
                  "--all-inactive",
                  "-f",
                  "--force",
                  "--keep-daemon",
                  "--keep-state"),
          "stop",
          withGlobalOptions(CommandRule.withArguments(ValueKind.NAME, 0, 1)),
          "version",
          withGlobalOptions(CommandRule.withoutArguments()),
          "prune",
          withGlobalOptions(CommandRule.withoutArguments())
              .allow(
                  ValueKind.TEXT,
                  "--filter",
                  "--max-used-space",
                  "--min-free-space",
                  "--reserved-space")
              .allow(ValueKind.NONE, "-a", "--all", "-f", "--force", "--verbose"));

  /** Strongly typed project-path configuration. */
  private final ProjectPathsConfig paths;

  /** Parser that applies the rules. */
  private final CommandRuleParser parser;

  /**
   * Creates a buildx command validator.
   *
   * @param paths strongly typed project-path configuration
   */
  @Inject
  public BuildxCommandValidator(ProjectPathsConfig paths) {
    this.paths = paths;
    this.parser = new CommandRuleParser(paths);
  }

  /**
   * Returns the Docker command group handled by this validator.
   *
   * @return {@code buildx}
   */
  @Override
  public String commandGroup() {
    return BUILDX_COMMAND;
  }

  /**
   * Validates a {@code docker buildx} command.
   *
   * @param tokens the tokenized docker buildx command
   * @return the validated command
   */
  @Override
  public CommandPolicy.ValidatedCommand validate(List<String> tokens) {
    if (tokens.size() < MIN_BUILDX_TOKENS) {
      throw new IllegalArgumentException(
          "Command too short; expected 'docker buildx <subcommand> ...'");
    }

    int subcommandIndex =
        parser.readOptions(tokens, BUILDX_TOKEN_START_INDEX, GLOBAL_OPTIONS, name -> {});
    if (subcommandIndex >= tokens.size()) {
      throw new IllegalArgumentException("Missing buildx subcommand (e.g., build/ls/prune)");
    }

    String subcommand = tokens.get(subcommandIndex);
    CommandRule rule = SUBCOMMANDS.get(subcommand);
    if (rule == null) {
      throw new IllegalArgumentException("Buildx subcommand not allowed: " + subcommand);
    }
    parser.requireAllowed(tokens, subcommandIndex + 1, rule);

    return new CommandPolicy.ValidatedCommand(
        tokens, paths.workspace().root(), paths.workspace().compose());
  }

  private static CommandRule withGlobalOptions(CommandRule rule) {
    return rule.allow(ValueKind.NAME, "--builder").allow(ValueKind.NONE, "-D", "--debug");
  }
}
