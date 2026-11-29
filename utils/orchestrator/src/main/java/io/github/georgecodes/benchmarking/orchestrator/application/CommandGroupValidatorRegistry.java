package io.github.georgecodes.benchmarking.orchestrator.application;

import io.quarkus.arc.All;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Function;
import java.util.stream.Collectors;

/** Registry of CDI-provided Docker command-group validators. */
@ApplicationScoped
public class CommandGroupValidatorRegistry {

  /** Validators keyed by Docker command-group token. */
  private final Map<String, CommandGroupValidator> validators;

  /**
   * Creates a validator registry from every CDI-discovered validator.
   *
   * <p>Two validators claiming the same command group fail fast instead of one silently replacing
   * the other's policy.
   *
   * @param validators command-group validators
   */
  @Inject
  public CommandGroupValidatorRegistry(@All List<CommandGroupValidator> validators) {
    this.validators =
        Map.copyOf(
            validators.stream()
                .collect(
                    Collectors.toMap(CommandGroupValidator::commandGroup, Function.identity())));
  }

  /**
   * Looks up the validator for a Docker command group.
   *
   * @param commandGroup Docker command-group token
   * @return matching validator when registered
   */
  public Optional<CommandGroupValidator> find(String commandGroup) {
    return Optional.ofNullable(validators.get(commandGroup));
  }
}
