package io.github.georgecodes.benchmarking.orchestrator.application;

import java.util.HashMap;
import java.util.Map;

/**
 * Describes the options and arguments that one Docker subcommand accepts.
 *
 * <p>A rule lists what is allowed. The parser rejects everything else.
 *
 * @param options allowed option names, including their dashes, and the kind of their value
 * @param argumentKind kind of the positional arguments
 * @param minArguments smallest number of positional arguments
 * @param maxArguments largest number of positional arguments
 */
record CommandRule(
    Map<String, ValueKind> options, ValueKind argumentKind, int minArguments, int maxArguments) {

  /** Kinds of values, which determine how a value is checked. */
  enum ValueKind {
    /** The option takes no value. */
    NONE,
    /** Any text that is not blank. */
    TEXT,
    /** The name of a service, builder, or similar object. */
    NAME,
    /** An explicit {@code NAME=value} build argument. */
    BUILD_ARGUMENT,
    /** A local path inside the workspace. */
    PATH
  }

  /** Creates a rule with an immutable option map. */
  CommandRule {
    options = Map.copyOf(options);
  }

  /**
   * Creates a rule without options for a command that takes positional arguments.
   *
   * @param kind kind of the positional arguments
   * @param min smallest number of positional arguments
   * @param max largest number of positional arguments
   * @return the rule
   */
  static CommandRule withArguments(ValueKind kind, int min, int max) {
    return new CommandRule(Map.of(), kind, min, max);
  }

  /**
   * Creates a rule without options for a command that takes no positional arguments.
   *
   * @return the rule
   */
  static CommandRule withoutArguments() {
    return withArguments(ValueKind.NONE, 0, 0);
  }

  /**
   * Returns a copy of this rule that also allows the given options.
   *
   * @param kind kind of the value that the options take
   * @param names option names, including their dashes
   * @return the extended rule
   */
  CommandRule allow(ValueKind kind, String... names) {
    Map<String, ValueKind> extended = new HashMap<>(options);
    for (String name : names) {
      extended.put(name, kind);
    }
    return new CommandRule(extended, argumentKind, minArguments, maxArguments);
  }
}
