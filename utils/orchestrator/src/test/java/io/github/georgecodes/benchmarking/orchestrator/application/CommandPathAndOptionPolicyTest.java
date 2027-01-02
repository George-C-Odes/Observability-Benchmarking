package io.github.georgecodes.benchmarking.orchestrator.application;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.github.georgecodes.benchmarking.orchestrator.domain.CommandTokenizer;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** Accepted and rejected forms of the Buildx, Compose, and common Docker options. */
class CommandPathAndOptionPolicyTest {

  @TempDir Path tempDir;

  private CommandPolicy policy;

  @BeforeEach
  void createPolicy() {
    ProjectPathsConfig paths = TestProjectPaths.onHost(tempDir.resolve("workspace").toString());
    policy =
        new CommandPolicy(
            paths,
            new CommandGroupValidatorRegistry(
                List.of(new ComposeCommandValidator(paths), new BuildxCommandValidator(paths))));
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "docker buildx build --load -t go:1 -f services/go/fiber/Dockerfile"
            + " --build-arg GO_VERSION=1 --build-arg BUILDKIT_BUILD_NAME=go:1 services/go/fiber",
        "docker buildx build --file=services/Dockerfile --tag=a:b --no-cache --pull ./services",
        "docker buildx build services -f services/Dockerfile --progress plain --target builder",
        "docker buildx build --build-arg URL=https://example.org/a@b:c .",
        "docker buildx --builder default build --platform linux/amd64 --label a=b -q .",
        "docker buildx --builder=default -D ls --no-trunc",
        "docker buildx ls --format json",
        "docker buildx inspect",
        "docker buildx inspect --bootstrap default",
        "docker buildx use default",
        "docker buildx rm --force first second",
        "docker buildx stop first",
        "docker buildx version",
        "docker buildx prune --all --force --filter until=24h --verbose",
        "docker compose --file compose/docker-compose.yml build --pull",
        "docker compose --profile=OBS --profile=SERVICES up -d --force-recreate go",
        "docker compose --profile=OBS --profile=SERVICES restart go",
        "docker compose rm -f -s go",
        "docker compose logs -ft --tail=-1 go",
        "docker compose logs -fn100 go",
        "docker compose down -v --remove-orphans -t 5",
        "docker compose config --services",
        "docker ps -aq --filter name=go",
        "docker images --digests go:1",
        "docker info -f json",
      })
  void acceptsSupportedCommands(String command) {
    List<String> argv = policy.validate(command).argv();

    List<String> tokens = CommandTokenizer.tokenize(command);
    assertEquals(
        tokens.subList(2, tokens.size()),
        argv.subList(argv.size() - tokens.size() + 2, argv.size()));
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        // An allowed word after another subcommand does not make it allowed.
        "docker buildx imagetools create build",
        "docker buildx history rm version",
        "docker buildx du ls",
        "docker buildx --builder imagetools inspect create version",
        "docker buildx --builder= imagetools ls",
        "docker buildx --unknown build .",
        "docker buildx -- build .",
        // Their effect is defined by files or remote endpoints that the policy cannot inspect.
        "docker buildx bake",
        "docker buildx create --use",
      })
  void rejectsOtherBuildxSubcommands(String command) {
    assertRejected(command);
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "--file=../outside/Dockerfile .",
        "--file=/outside/Dockerfile .",
        "-f ../outside/Dockerfile .",
        "-f../outside/Dockerfile .",
        "-f=../outside/Dockerfile .",
        "-f - .",
        "-f- .",
        "--file=- .",
        "-f https://example.org/Dockerfile .",
        "--file= .",
        "--file",
        "-f services/Dockerfile",
        "-qf../outside/Dockerfile .",
        "..",
        "/outside",
        "//outside/share",
        "services/../../outside",
        "-",
        "https://example.org/repository.git",
        "git://example.org/repository",
        "git@example.org:owner/repository",
        "github.com/owner/repository",
        "first second",
      })
  void rejectsBuildInputOutsideTheWorkspace(String arguments) {
    assertRejected("docker buildx build " + arguments);
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "--push",
        "--output type=local,dest=/outside",
        "--output=type=registry",
        "-o /outside",
        "-o/outside",
        "--cache-to type=local,dest=/outside",
        "--cache-from type=local,src=/outside",
        "--build-context extra=/outside",
        "--secret id=a,src=/outside",
        "--ssh default",
        "--allow security.insecure",
        "--allow=network.host",
        "--network host",
        "--iidfile /outside",
        "--metadata-file /outside",
        "--load=true",
        "--tag --push",
        "--tag= --load",
        "--build-arg TOKEN",
        "--build-arg =value",
        "--build-arg BUILDKIT_SYNTAX=example/frontend",
        "--build-arg=buildkit_syntax=example/frontend",
        "--context=remote",
        "--config=/outside",
      })
  void rejectsBuildOptionsOutsideTheAllowlist(String option) {
    assertRejected("docker buildx build " + option + " .");
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "docker buildx ls extra",
        "docker buildx version --debug extra",
        "docker buildx inspect first second",
        "docker buildx use",
        "docker buildx stop first second",
        "docker buildx prune everything",
        "docker buildx prune --load",
        "docker buildx rm --push",
      })
  void rejectsUnexpectedArgumentsOfOtherSubcommands(String command) {
    assertRejected(command);
  }

  /** An empty inline value must not hide the real subcommand from the allowlist. */
  @Test
  void rejectsEmptyInlineValueThatHidesTheComposeSubcommand() {
    assertRejected("docker compose --profile= exec up sh");
    assertRejected("docker compose --file= run up sh");
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "build --push",
        "build --ssh default",
        "build --build-arg TOKEN",
        "config --output /outside",
        "config -o/outside",
        "config -qo /outside",
        "up --unknown",
        "up -- go",
        "up ../outside",
        "version extra",
      })
  void rejectsOptionsOfComposeSubcommandsOutsideTheAllowlist(String arguments) {
    assertRejected("docker compose " + arguments);
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "-",
        "oci://example.org/project:1",
        "https://example.org/repository.git",
        "git@example.org:owner/repository",
        "GitHub.com/owner/repository",
        "//outside/docker-compose.yml",
        "C:/../../outside/docker-compose.yml",
        "C:\\..\\outside\\docker-compose.yml",
        "\\\\server/../../outside/docker-compose.yml",
      })
  void rejectsComposeFilesThatAreNotInTheWorkspace(String path) {
    assertRejected("docker compose -f " + path + " config");
    assertRejected("docker compose --file=" + path + " config");
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "docker ps --host=tcp://example.org:2375",
        "docker ps -Htcp://example.org:2375",
        "docker ps -H=tcp://example.org:2375",
        "docker info --context=remote",
        "docker images --config=/outside",
        "docker version --tlsverify=false",
      })
  void rejectsInlineFormsOfDaemonOptions(String command) {
    assertRejected(command);
  }

  /** Every command that the dashboard offers from the repository's run configurations. */
  @Test
  void acceptsEveryPresetOfTheRepository() {
    ProjectPathsConfig repository =
        TestProjectPaths.onHost(Path.of("../..").toAbsolutePath().normalize().toString());
    CommandPolicy repositoryPolicy =
        new CommandPolicy(
            repository,
            new CommandGroupValidatorRegistry(
                List.of(
                    new ComposeCommandValidator(repository),
                    new BuildxCommandValidator(repository),
                    new BuilderCommandValidator(repository))));
    List<RunPreset> presets = new RunPresetService(repository).listPresets();

    assertTrue(presets.stream().anyMatch(preset -> preset.command().contains("docker buildx")));
    assertTrue(presets.stream().anyMatch(preset -> preset.command().contains("docker compose")));
    for (RunPreset preset : presets) {
      assertDoesNotThrow(() -> repositoryPolicy.validate(preset.command()), preset.sourceFile());
    }
  }

  private void assertRejected(String command) {
    assertThrows(IllegalArgumentException.class, () -> policy.validate(command), command);
  }
}
