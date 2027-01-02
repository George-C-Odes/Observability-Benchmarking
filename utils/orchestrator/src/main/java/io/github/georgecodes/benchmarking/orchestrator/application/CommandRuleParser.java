package io.github.georgecodes.benchmarking.orchestrator.application;

import io.github.georgecodes.benchmarking.orchestrator.application.CommandRule.ValueKind;
import java.util.List;
import java.util.Locale;
import java.util.function.Consumer;
import java.util.regex.Pattern;

/**
 * Checks command tokens against a {@link CommandRule}.
 *
 * <p>It reads options the way the Docker CLI does: {@code --name value}, {@code --name=value},
 * {@code -n value}, {@code -nvalue}, {@code -n=value}, and combined short flags such as {@code
 * -aq}. Forms that could be read in two ways are rejected.
 */
final class CommandRuleParser {

  /** Prefix for command-line options. */
  private static final String OPTION_PREFIX = "-";

  /** Prefix for long command-line options. */
  private static final String LONG_OPTION_PREFIX = "--";

  /** Separator used by inline option values. */
  private static final char VALUE_SEPARATOR = '=';

  /** Allowed names of services, builders, and similar objects. */
  private static final Pattern NAME = Pattern.compile("[A-Za-z0-9][A-Za-z0-9_.-]*");

  /** Required form of a build argument: a value must be given, not taken from the environment. */
  private static final Pattern BUILD_ARGUMENT = Pattern.compile("[A-Za-z_][A-Za-z0-9_.-]*=.*");

  /** Build argument that replaces the program that interprets the Dockerfile. */
  private static final String FRONTEND_ARGUMENT = "BUILDKIT_SYNTAX=";

  /** Workspace path validator. */
  private final WorkspacePathValidator pathValidator;

  /**
   * Creates a parser.
   *
   * @param paths strongly typed project-path configuration
   */
  CommandRuleParser(ProjectPathsConfig paths) {
    this.pathValidator = new WorkspacePathValidator(paths);
  }

  /**
   * Checks all tokens from the given index up to the end of the command.
   *
   * @param tokens the tokenized command
   * @param startIndex index of the first option or argument
   * @param rule allowed options and arguments
   */
  void requireAllowed(List<String> tokens, int startIndex, CommandRule rule) {
    int arguments = 0;
    int index = startIndex;
    while (index < tokens.size()) {
      if (isOption(tokens.get(index))) {
        index = readOptions(tokens, index, rule, name -> {});
      } else {
        arguments++;
        requireAllowedArgument(tokens.get(index), arguments, rule);
        index++;
      }
    }
    if (arguments < rule.minArguments()) {
      throw new IllegalArgumentException("Missing command argument");
    }
  }

  /**
   * Checks consecutive options and stops at the first token that is not an option.
   *
   * @param tokens the tokenized command
   * @param startIndex index of the first possible option
   * @param rule allowed options
   * @param seen receives the name of each option
   * @return index of the first token that is not an option
   */
  int readOptions(List<String> tokens, int startIndex, CommandRule rule, Consumer<String> seen) {
    int index = startIndex;
    while (index < tokens.size() && isOption(tokens.get(index))) {
      index =
          tokens.get(index).startsWith(LONG_OPTION_PREFIX)
              ? readLongOption(tokens, index, rule, seen)
              : readShortOptions(tokens, index, rule, seen);
    }
    return index;
  }

  private static boolean isOption(String token) {
    return token.startsWith(OPTION_PREFIX);
  }

  private void requireAllowedArgument(String argument, int count, CommandRule rule) {
    if (count > rule.maxArguments()) {
      throw new IllegalArgumentException("Unexpected command argument: " + argument);
    }
    requireAllowedValue("argument", argument, rule.argumentKind());
  }

  private int readLongOption(
      List<String> tokens, int index, CommandRule rule, Consumer<String> seen) {
    String token = tokens.get(index);
    int separator = token.indexOf(VALUE_SEPARATOR);
    String name = separator < 0 ? token : token.substring(0, separator);
    ValueKind kind = kindOf(name, rule);
    seen.accept(name);

    if (kind == ValueKind.NONE) {
      if (separator >= 0) {
        throw new IllegalArgumentException("Option does not take a value: " + name);
      }
      return index + 1;
    }
    if (separator >= 0) {
      requireAllowedValue(name, token.substring(separator + 1), kind);
      return index + 1;
    }
    return readFollowingValue(tokens, index, name, kind);
  }

  private int readShortOptions(
      List<String> tokens, int index, CommandRule rule, Consumer<String> seen) {
    String token = tokens.get(index);
    if (OPTION_PREFIX.equals(token)) {
      throw new IllegalArgumentException("Standard input is not allowed");
    }
    for (int position = 1; position < token.length(); position++) {
      String name = OPTION_PREFIX + token.charAt(position);
      ValueKind kind = kindOf(name, rule);
      seen.accept(name);
      if (kind != ValueKind.NONE) {
        String attached = token.substring(position + 1);
        if (attached.isEmpty()) {
          return readFollowingValue(tokens, index, name, kind);
        }
        boolean separated = attached.charAt(0) == VALUE_SEPARATOR;
        requireAllowedValue(name, separated ? attached.substring(1) : attached, kind);
        return index + 1;
      }
    }
    return index + 1;
  }

  private int readFollowingValue(List<String> tokens, int index, String name, ValueKind kind) {
    if (index + 1 >= tokens.size()) {
      throw new IllegalArgumentException("Missing value for option: " + name);
    }
    String value = tokens.get(index + 1);
    if (isOption(value)) {
      throw new IllegalArgumentException("Missing value for option: " + name);
    }
    requireAllowedValue(name, value, kind);
    return index + 2;
  }

  private static ValueKind kindOf(String name, CommandRule rule) {
    ValueKind kind = rule.options().get(name);
    if (kind == null) {
      throw new IllegalArgumentException("Option not allowed: " + name);
    }
    return kind;
  }

  private void requireAllowedValue(String name, String value, ValueKind kind) {
    if (value.isBlank()) {
      throw new IllegalArgumentException("Missing value for option: " + name);
    }
    boolean allowed =
        switch (kind) {
          case NONE -> false;
          case TEXT -> true;
          case NAME -> NAME.matcher(value).matches();
          case BUILD_ARGUMENT -> isAllowedBuildArgument(value);
          case PATH -> {
            pathValidator.ensureUnderWorkspace(value);
            yield true;
          }
        };
    if (!allowed) {
      throw new IllegalArgumentException("Value not allowed for " + name + ": " + value);
    }
  }

  private static boolean isAllowedBuildArgument(String value) {
    return BUILD_ARGUMENT.matcher(value).matches()
        && !value.toUpperCase(Locale.ROOT).startsWith(FRONTEND_ARGUMENT);
  }
}
