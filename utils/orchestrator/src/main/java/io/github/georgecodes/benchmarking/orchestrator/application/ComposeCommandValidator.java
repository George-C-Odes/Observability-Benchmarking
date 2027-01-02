package io.github.georgecodes.benchmarking.orchestrator.application;

import io.github.georgecodes.benchmarking.orchestrator.application.CommandRule.ValueKind;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Validates {@code docker compose} commands and applies orchestrator compose defaults. */
@ApplicationScoped
public final class ComposeCommandValidator implements CommandGroupValidator {

  /** Docker Compose command group. */
  private static final String COMPOSE_COMMAND = "compose";

  /** Minimum token count for {@code docker compose <subcommand>}. */
  private static final int MIN_COMPOSE_TOKENS = 3;

  /** Index where Compose global options start. */
  private static final int COMPOSE_OPTION_START_INDEX = 2;

  /** Insertion index for default Compose options. */
  private static final int DEFAULT_OPTION_INSERT_INDEX = 2;

  /** Insertion index for default Compose option values. */
  private static final int DEFAULT_OPTION_VALUE_INSERT_INDEX = 3;

  /** Compose project-directory option. */
  private static final String PROJECT_DIRECTORY_OPTION = "--project-directory";

  /** Compose long file option. */
  private static final String FILE_OPTION = "--file";

  /** Compose short file option. */
  private static final String SHORT_FILE_OPTION = "-f";

  /** Compose env-file option. */
  private static final String ENV_FILE_OPTION = "--env-file";

  /** Option that sets the shutdown timeout. */
  private static final String TIMEOUT_OPTION = "--timeout";

  /** Option that reduces the output. */
  private static final String QUIET_OPTION = "--quiet";

  /** Option that includes or lists volumes. */
  private static final String VOLUMES_OPTION = "--volumes";

  /** Option that selects the output format. */
  private static final String FORMAT_OPTION = "--format";

  /** Compose global options, which come before the subcommand. */
  private static final CommandRule GLOBAL_OPTIONS =
      CommandRule.withoutArguments()
          .allow(
              ValueKind.PATH,
              PROJECT_DIRECTORY_OPTION,
              FILE_OPTION,
              SHORT_FILE_OPTION,
              ENV_FILE_OPTION)
          .allow(
              ValueKind.TEXT,
              "--profile",
              "--project-name",
              "-p",
              "--ansi",
              "--parallel",
              "--progress")
          .allow(ValueKind.NONE, "--compatibility");

  /** Allowed subcommands with their options. Their arguments are service names. */
  private static final Map<String, CommandRule> SUBCOMMANDS =
      Map.ofEntries(
          Map.entry(
              "up",
              forServices()
                  .allow(
                      ValueKind.NONE,
                      "-d",
                      "--detach",
                      "--build",
                      "--no-build",
                      "--force-recreate",
                      "--no-recreate",
                      "--always-recreate-deps",
                      "--no-deps",
                      "--no-start",
                      "--no-color",
                      "--no-log-prefix",
                      "--timestamps",
                      "--quiet-build",
                      "--quiet-pull",
                      "--remove-orphans",
                      "-V",
                      "--renew-anon-volumes",
                      "--abort-on-container-exit",
                      "--abort-on-container-failure",
                      "--attach-dependencies",
                      "--wait",
                      "-y",
                      "--yes")
                  .allow(
                      ValueKind.TEXT, "--pull", "--scale", "-t", TIMEOUT_OPTION, "--wait-timeout")
                  .allow(ValueKind.NAME, "--attach", "--no-attach", "--exit-code-from")),
          Map.entry(
              "down",
              forServices()
                  .allow(ValueKind.NONE, "--remove-orphans", "-v", VOLUMES_OPTION)
                  .allow(ValueKind.TEXT, "--rmi", "-t", TIMEOUT_OPTION)),
          Map.entry(
              "ps",
              forServices()
                  .allow(
                      ValueKind.NONE,
                      "-a",
                      "--all",
                      "--no-trunc",
                      "--orphans",
                      "-q",
                      QUIET_OPTION,
                      "--services")
                  .allow(ValueKind.TEXT, "--filter", FORMAT_OPTION, "--status")),
          Map.entry(
              "logs",
              forServices()
                  .allow(
                      ValueKind.NONE,
                      "-f",
                      "--follow",
                      "--no-color",
                      "--no-log-prefix",
                      "-t",
                      "--timestamps")
                  .allow(ValueKind.TEXT, "--index", "--since", "--until", "-n", "--tail")),
          Map.entry(
              "pull",
              forServices()
                  .allow(
                      ValueKind.NONE,
                      "--ignore-buildable",
                      "--ignore-pull-failures",
                      "--include-deps",
                      "-q",
                      QUIET_OPTION)
                  .allow(ValueKind.TEXT, "--policy")),
          Map.entry(
              "build",
              forServices()
                  .allow(
                      ValueKind.NONE,
                      "--check",
                      "--no-cache",
                      "--print",
                      "--pull",
                      "-q",
                      QUIET_OPTION,
                      "--with-dependencies")
                  .allow(ValueKind.TEXT, "-m", "--memory")
                  .allow(ValueKind.NAME, "--builder")
                  .allow(ValueKind.BUILD_ARGUMENT, "--build-arg")),
          Map.entry(
              "restart",
              forServices()
                  .allow(ValueKind.NONE, "--no-deps")
                  .allow(ValueKind.TEXT, "-t", TIMEOUT_OPTION)),
          Map.entry(
              "start",
              forServices()
                  .allow(ValueKind.NONE, "--wait")
                  .allow(ValueKind.TEXT, "--wait-timeout")),
          Map.entry("stop", forServices().allow(ValueKind.TEXT, "-t", TIMEOUT_OPTION)),
          Map.entry("top", forServices()),
          Map.entry(
              "config",
              forServices()
                  .allow(
                      ValueKind.NONE,
                      "--environment",
                      "--images",
                      "--lock-image-digests",
                      "--models",
                      "--networks",
                      "--no-consistency",
                      "--no-env-resolution",
                      "--no-interpolate",
                      "--no-normalize",
                      "--no-path-resolution",
                      "--profiles",
                      "-q",
                      QUIET_OPTION,
                      "--resolve-image-digests",
                      "--services",
                      "--variables",
                      VOLUMES_OPTION)
                  .allow(ValueKind.TEXT, FORMAT_OPTION, "--hash")),
          Map.entry(
              "version",
              CommandRule.withoutArguments()
                  .allow(ValueKind.NONE, "--short")
                  .allow(ValueKind.TEXT, "-f", FORMAT_OPTION)),
          Map.entry(
              "rm",
              forServices()
                  .allow(ValueKind.NONE, "-f", "--force", "-s", "--stop", "-v", VOLUMES_OPTION)));

  /** Strongly typed project-path configuration. */
  private final ProjectPathsConfig paths;

  /** Parser that applies the rules. */
  private final CommandRuleParser parser;

  /**
   * Creates a Compose command validator.
   *
   * @param paths strongly typed project-path configuration
   */
  @Inject
  public ComposeCommandValidator(ProjectPathsConfig paths) {
    this.paths = paths;
    this.parser = new CommandRuleParser(paths);
  }

  /**
   * Returns the Docker command group handled by this validator.
   *
   * @return {@code compose}
   */
  @Override
  public String commandGroup() {
    return COMPOSE_COMMAND;
  }

  /**
   * Validates a {@code docker compose} command and applies default compose path options when
   * absent.
   *
   * @param tokens the tokenized docker compose command
   * @return the validated command with normalized compose defaults applied
   */
  @Override
  public CommandPolicy.ValidatedCommand validate(List<String> tokens) {
    requireMinimumTokens(tokens);

    ComposeGlobalState globalState = new ComposeGlobalState();
    int subcommandIndex =
        parser.readOptions(
            tokens, COMPOSE_OPTION_START_INDEX, GLOBAL_OPTIONS, name -> globalState.mark(name));
    parser.requireAllowed(tokens, subcommandIndex + 1, requireSubcommand(tokens, subcommandIndex));

    List<String> argv = new ArrayList<>(tokens);
    String composeDir = paths.workspace().compose();
    Path composePath = Path.of(composeDir);

    addDefaultProjectDirectory(argv, globalState, composeDir);
    addDefaultComposeFile(argv, globalState, composePath);
    addDefaultEnvFile(argv, globalState, composePath);

    return new CommandPolicy.ValidatedCommand(argv, paths.workspace().root(), composeDir);
  }

  /**
   * Ensures the token list can contain a Compose subcommand.
   *
   * @param tokens the tokenized command
   */
  private static void requireMinimumTokens(List<String> tokens) {
    if (tokens.size() < MIN_COMPOSE_TOKENS) {
      throw new IllegalArgumentException(
          "Command too short; expected 'docker compose <subcommand> ...'");
    }
  }

  /**
   * Ensures the resolved Compose subcommand is present and allowed.
   *
   * @param tokens the tokenized command
   * @param subcommandIndex the resolved subcommand index
   * @return options and arguments of the subcommand
   */
  private static CommandRule requireSubcommand(List<String> tokens, int subcommandIndex) {
    if (subcommandIndex >= tokens.size()) {
      throw new IllegalArgumentException("Missing compose subcommand (e.g., up/down/ps/logs)");
    }

    String subcommand = tokens.get(subcommandIndex);
    CommandRule rule = SUBCOMMANDS.get(subcommand);
    if (rule == null) {
      throw new IllegalArgumentException("Compose subcommand not allowed: " + subcommand);
    }
    return rule;
  }

  private static CommandRule forServices() {
    return CommandRule.withArguments(ValueKind.NAME, 0, Integer.MAX_VALUE)
        .allow(ValueKind.NONE, "--dry-run");
  }

  /**
   * Adds a default project directory when the caller omitted one.
   *
   * @param argv mutable command arguments
   * @param globalState parsed global option state
   * @param composeDir container-visible compose directory
   */
  private static void addDefaultProjectDirectory(
      List<String> argv, ComposeGlobalState globalState, String composeDir) {
    if (!globalState.hasProjectDir) {
      argv.add(DEFAULT_OPTION_INSERT_INDEX, PROJECT_DIRECTORY_OPTION);
      argv.add(DEFAULT_OPTION_VALUE_INSERT_INDEX, composeDir);
    }
  }

  /**
   * Adds a default compose file when the caller omitted one.
   *
   * @param argv mutable command arguments
   * @param globalState parsed global option state
   * @param composePath container-visible compose directory path
   */
  private static void addDefaultComposeFile(
      List<String> argv, ComposeGlobalState globalState, Path composePath) {
    if (!globalState.hasFile) {
      String file = composePath.resolve("docker-compose.yml").toString();
      argv.add(DEFAULT_OPTION_INSERT_INDEX, SHORT_FILE_OPTION);
      argv.add(DEFAULT_OPTION_VALUE_INSERT_INDEX, file);
    }
  }

  /**
   * Adds a default compose env file when the caller omitted one.
   *
   * @param argv mutable command arguments
   * @param globalState parsed global option state
   * @param composePath container-visible compose directory path
   */
  private static void addDefaultEnvFile(
      List<String> argv, ComposeGlobalState globalState, Path composePath) {
    if (!globalState.hasEnvFile) {
      String envFile = composePath.resolve(".env").toString();
      argv.add(DEFAULT_OPTION_INSERT_INDEX, ENV_FILE_OPTION);
      argv.add(DEFAULT_OPTION_VALUE_INSERT_INDEX, envFile);
    }
  }

  /** Mutable tracking for Compose global options explicitly supplied by the caller. */
  private static final class ComposeGlobalState {

    /** Whether {@code --project-directory} was supplied. */
    private boolean hasProjectDir;

    /** Whether {@code --file} or {@code -f} was supplied. */
    private boolean hasFile;

    /** Whether {@code --env-file} was supplied. */
    private boolean hasEnvFile;

    /**
     * Marks an option as supplied.
     *
     * @param option the option name
     */
    private void mark(String option) {
      if (PROJECT_DIRECTORY_OPTION.equals(option)) {
        hasProjectDir = true;
      }
      if (FILE_OPTION.equals(option) || SHORT_FILE_OPTION.equals(option)) {
        hasFile = true;
      }
      if (ENV_FILE_OPTION.equals(option)) {
        hasEnvFile = true;
      }
    }
  }
}
