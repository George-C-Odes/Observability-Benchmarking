package io.github.georgecodes.benchmarking.orchestrator.application;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class CommandGroupValidatorRegistryTest {

  @Test
  void findsValidatorsByExactCommandGroupOnly() {
    CommandGroupValidator compose = validator("compose");
    CommandGroupValidator buildx = validator("buildx");

    CommandGroupValidatorRegistry registry =
        new CommandGroupValidatorRegistry(List.of(compose, buildx));

    assertSame(compose, registry.find("compose").orElseThrow());
    assertSame(buildx, registry.find("buildx").orElseThrow());
    assertTrue(registry.find("COMPOSE").isEmpty());
    assertTrue(registry.find("run").isEmpty());
  }

  @Test
  void rejectsTwoValidatorsForTheSameCommandGroup() {
    List<CommandGroupValidator> duplicates = List.of(validator("compose"), validator("compose"));

    IllegalStateException error =
        assertThrows(
            IllegalStateException.class, () -> new CommandGroupValidatorRegistry(duplicates));

    assertTrue(error.getMessage().contains("compose"), error.getMessage());
  }

  @Test
  void keepsASnapshotOfTheDiscoveredValidators() {
    List<CommandGroupValidator> discovered = new ArrayList<>(List.of(validator("compose")));
    CommandGroupValidatorRegistry registry = new CommandGroupValidatorRegistry(discovered);

    discovered.clear();

    assertEquals("compose", registry.find("compose").orElseThrow().commandGroup());
  }

  private static CommandGroupValidator validator(String commandGroup) {
    return new CommandGroupValidator() {
      @Override
      public String commandGroup() {
        return commandGroup;
      }

      @Override
      public CommandPolicy.ValidatedCommand validate(List<String> tokens) {
        throw new UnsupportedOperationException("not used by registry tests");
      }
    };
  }
}
