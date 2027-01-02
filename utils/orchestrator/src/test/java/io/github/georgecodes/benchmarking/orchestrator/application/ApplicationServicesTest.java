package io.github.georgecodes.benchmarking.orchestrator.application;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assumptions.assumeFalse;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.Collections;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class ApplicationServicesTest {

  @TempDir Path tempDir;

  @Test
  void envFileServiceReadsUpdatesAndBacksUpFiles() throws Exception {
    Path envFile = tempDir.resolve("compose.env");
    Files.writeString(envFile, "OLD=1\n");

    EnvFileService service =
        new EnvFileService(pathsConfig(tempDir, envFile, tempDir.resolve("benchmark-targets.txt")));

    EnvFileService.EnvFileContent read = service.readEnvFile();
    assertEquals("OLD=1\n", read.content());
    assertEquals(envFile.toAbsolutePath().toString(), read.absolutePath());

    EnvFileService.EnvFileUpdate update = service.updateEnvFile("NEW=2\n", null);
    assertEquals("Environment file updated successfully", update.message());
    assertTrue(update.backupFilename().startsWith("compose.env.backup."));
    assertEquals("NEW=2\n", Files.readString(envFile));
    assertEquals("OLD=1\n", Files.readString(envFile.resolveSibling(update.backupFilename())));
  }

  @Test
  void envFileServiceRejectsMissingEmptyAndUnreadableFiles() throws Exception {
    Path missing = tempDir.resolve("missing.env");
    EnvFileService service =
        new EnvFileService(pathsConfig(tempDir, missing, tempDir.resolve("targets.txt")));

    EnvFileService.EnvFileException missingEx =
        assertThrows(EnvFileService.EnvFileException.class, service::readEnvFile);
    assertEquals(ServiceException.Type.NOT_FOUND, missingEx.getType());

    EnvFileService.EnvFileException missingUpdateEx =
        assertThrows(
            EnvFileService.EnvFileException.class, () -> service.updateEnvFile("NEW=1\n", null));
    assertEquals(ServiceException.Type.NOT_FOUND, missingUpdateEx.getType());
    assertFalse(Files.exists(missing), "an update must not create the file");

    for (String empty : new String[] {null, ""}) {
      EnvFileService.EnvFileException emptyEx =
          assertThrows(
              EnvFileService.EnvFileException.class, () -> service.updateEnvFile(empty, null));
      assertEquals(ServiceException.Type.VALIDATION_ERROR, emptyEx.getType());
    }

    Path directory = tempDir.resolve("env-dir");
    Files.createDirectory(directory);
    EnvFileService unreadableService =
        new EnvFileService(pathsConfig(tempDir, directory, tempDir.resolve("targets.txt")));

    EnvFileService.EnvFileException ioEx =
        assertThrows(EnvFileService.EnvFileException.class, unreadableService::readEnvFile);
    assertEquals(ServiceException.Type.IO_ERROR, ioEx.getType());

    EnvFileService.EnvFileException updateIoEx =
        assertThrows(
            EnvFileService.EnvFileException.class,
            () -> unreadableService.updateEnvFile("NEW=1\n", null));
    assertEquals(ServiceException.Type.IO_ERROR, updateIoEx.getType());
  }

  @Test
  void envFileServiceHidesTheApiKeyAndKeepsItOnSave() throws Exception {
    String original = "A: 1\r\n# old ORCH_API_KEY\r\nORCH_API_KEY: s$1\\e # note\r\nB: 2\r\n";
    Path envFile = Files.writeString(tempDir.resolve("secret.env"), original);
    EnvFileService service =
        new EnvFileService(pathsConfig(tempDir, envFile, tempDir.resolve("targets.txt")));

    EnvFileService.EnvFileContent read = service.readEnvFile();
    assertEquals(
        "A: 1\r\n# old ORCH_API_KEY\r\nORCH_API_KEY: ********\r\nB: 2\r\n", read.content());

    EnvFileService.EnvFileUpdate saved =
        service.updateEnvFile(read.content().replace("A: 1", "A: 3"), read.version());
    assertEquals(original.replace("A: 1", "A: 3"), Files.readString(envFile));
    assertEquals(service.readEnvFile().version(), saved.version());

    // A version that depended on the key could be used to check guesses of it.
    Files.writeString(envFile, Files.readString(envFile).replace("s$1", "other"));
    assertEquals(saved.version(), service.readEnvFile().version());

    service.updateEnvFile("ORCH_API_KEY: new\n", saved.version());
    assertEquals("ORCH_API_KEY: new\n", Files.readString(envFile));
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "ORCH_API_KEY: ********x\n",
        "ORCH_API_KEY: x********\n",
        "ORCH_API_KEY: ********\nORCH_API_KEY: ********\n",
        "ORCH_API_KEY: *******\n",
        "ORCH_API_KEY: *\n",
      })
  void envFileServiceRefusesAMaskThatItCannotRestore(String content) throws Exception {
    Path envFile = Files.writeString(tempDir.resolve("refused.env"), "ORCH_API_KEY: secret\n");
    EnvFileService service =
        new EnvFileService(pathsConfig(tempDir, envFile, tempDir.resolve("targets.txt")));

    EnvFileService.EnvFileException refused =
        assertThrows(
            EnvFileService.EnvFileException.class, () -> service.updateEnvFile(content, null));

    assertEquals(ServiceException.Type.VALIDATION_ERROR, refused.getType());
    assertEquals("ORCH_API_KEY: secret\n", Files.readString(envFile));
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "ORCH_API_KEY=secret",
        "  export ORCH_API_KEY = 'secret'",
        "#ORCH_API_KEY:secret",
        // Compose skips a byte order mark and these blanks, so the key is in use.
        "\uFEFFORCH_API_KEY: secret",
        "\u000BORCH_API_KEY: secret",
        "\fORCH_API_KEY: secret",
        "\u0085ORCH_API_KEY: secret",
        "\u00A0ORCH_API_KEY\u00A0: secret",
      })
  void envFileServiceHidesEveryFormOfTheApiKey(String line) throws Exception {
    Path envFile = Files.writeString(tempDir.resolve("forms.env"), line);
    EnvFileService service =
        new EnvFileService(pathsConfig(tempDir, envFile, tempDir.resolve("targets.txt")));

    String content = service.readEnvFile().content();
    assertFalse(content.contains("secret"), content);
    service.updateEnvFile(content, null);
    assertEquals(line, Files.readString(envFile));
  }

  @Test
  void envFileServiceDoesNotExchangeAnActiveAndACommentedKey() throws Exception {
    String original = "# ORCH_API_KEY: archived\nORCH_API_KEY: live\n";
    Path envFile = Files.writeString(tempDir.resolve("two-keys.env"), original);
    EnvFileService service =
        new EnvFileService(pathsConfig(tempDir, envFile, tempDir.resolve("targets.txt")));

    service.updateEnvFile(service.readEnvFile().content(), null);
    assertEquals(original, Files.readString(envFile));

    String swapped = "ORCH_API_KEY: ********\n# ORCH_API_KEY: ********\n";
    EnvFileService.EnvFileException refused =
        assertThrows(
            EnvFileService.EnvFileException.class, () -> service.updateEnvFile(swapped, null));
    assertEquals(ServiceException.Type.VALIDATION_ERROR, refused.getType());
    assertEquals(original, Files.readString(envFile));

    service.updateEnvFile("# ORCH_API_KEY: ********\nORCH_API_KEY: new\n", null);
    assertEquals("# ORCH_API_KEY: archived\nORCH_API_KEY: new\n", Files.readString(envFile));
  }

  @Test
  void envFileServiceRefusesToOverwriteChangesMadeSinceTheRead() throws Exception {
    Path envFile = Files.writeString(tempDir.resolve("versioned.env"), "A: 1\n");
    EnvFileService service =
        new EnvFileService(pathsConfig(tempDir, envFile, tempDir.resolve("targets.txt")));
    String loaded = service.readEnvFile().version();

    String saved = service.updateEnvFile("A: 2\n", loaded).version();
    assertEquals(service.readEnvFile().version(), saved);
    service.updateEnvFile("A: 3\n", saved);

    Files.writeString(envFile, "A: 3\nEDITED: elsewhere\n");
    long filesBefore = countFiles(tempDir);
    EnvFileService.EnvFileException conflict =
        assertThrows(
            EnvFileService.EnvFileException.class, () -> service.updateEnvFile("A: 4\n", saved));
    assertEquals(ServiceException.Type.CONFLICT, conflict.getType());
    assertEquals("A: 3\nEDITED: elsewhere\n", Files.readString(envFile));
    assertEquals(filesBefore, countFiles(tempDir), "a refused update must not leave a backup");
  }

  @Test
  void benchmarkTargetsServiceRefusesToOverwriteChangesMadeSinceTheRead() throws Exception {
    Path targets =
        Files.writeString(tempDir.resolve("versioned.txt"), "# header\nhttp://one.example\n");
    BenchmarkTargetsService service =
        new BenchmarkTargetsService(pathsConfig(tempDir, tempDir.resolve(".env"), targets));
    String loaded = service.readTargets().version();

    String saved = service.updateTargets(List.of("http://two.example"), loaded).version();
    assertEquals(service.readTargets().version(), saved);

    // Only a comment changed, so the URL list alone would not show it.
    Files.writeString(targets, "# new header\nhttp://two.example\n");
    BenchmarkTargetsService.BenchmarkTargetsException conflict =
        assertThrows(
            BenchmarkTargetsService.BenchmarkTargetsException.class,
            () -> service.updateTargets(List.of("http://three.example"), saved));
    assertEquals(ServiceException.Type.CONFLICT, conflict.getType());
    assertEquals("# new header\nhttp://two.example\n", Files.readString(targets));
  }

  private static long countFiles(Path directory) throws Exception {
    try (var files = Files.list(directory)) {
      return files.count();
    }
  }

  @Test
  void benchmarkTargetsServiceReadsUpdatesAndPreservesComments() throws Exception {
    Path targetsFile = tempDir.resolve("benchmark-targets.txt");
    Files.writeString(
        targetsFile,
        "# header\n\nhttp://one.example\n# ignored inline comment\nhttps://two.example\n");

    BenchmarkTargetsService service =
        new BenchmarkTargetsService(
            pathsConfig(tempDir, tempDir.resolve("compose.env"), targetsFile));

    BenchmarkTargetsService.BenchmarkTargetsContent read = service.readTargets();
    assertEquals(List.of("http://one.example", "https://two.example"), read.urls());
    assertEquals(targetsFile.toAbsolutePath().toString(), read.absolutePath());

    BenchmarkTargetsService.BenchmarkTargetsUpdate update =
        service.updateTargets(List.of("https://three.example", "http://four.example"), null);

    assertEquals("Benchmark targets updated successfully (2 URLs)", update.message());
    assertTrue(update.backupFilename().startsWith("benchmark-targets.txt.backup."));
    assertEquals(
        "# header\n\nhttps://three.example\nhttp://four.example\n# ignored inline comment\n",
        Files.readString(targetsFile));
    assertTrue(Files.exists(targetsFile.resolveSibling(update.backupFilename())));
  }

  @Test
  void benchmarkTargetsServiceRejectsInvalidMissingAndUnreadableInputs() throws Exception {
    Path missing = tempDir.resolve("missing-targets.txt");
    BenchmarkTargetsService service =
        new BenchmarkTargetsService(pathsConfig(tempDir, tempDir.resolve("compose.env"), missing));

    BenchmarkTargetsService.BenchmarkTargetsException missingEx =
        assertThrows(BenchmarkTargetsService.BenchmarkTargetsException.class, service::readTargets);
    assertEquals(ServiceException.Type.NOT_FOUND, missingEx.getType());
    assertEquals(
        ServiceException.Type.NOT_FOUND,
        assertThrows(
                BenchmarkTargetsService.BenchmarkTargetsException.class,
                () -> service.updateTargets(List.of("http://one.example"), null))
            .getType());
    assertFalse(Files.exists(missing), "an update must not create the file");

    // The last one has no scheme at all.
    for (String url : new String[] {null, "one.example/path"}) {
      assertEquals(
          ServiceException.Type.VALIDATION_ERROR,
          assertThrows(
                  BenchmarkTargetsService.BenchmarkTargetsException.class,
                  () -> service.updateTargets(Collections.singletonList(url), null))
              .getType());
    }

    assertEquals(
        ServiceException.Type.VALIDATION_ERROR,
        assertThrows(
                BenchmarkTargetsService.BenchmarkTargetsException.class,
                () -> service.updateTargets(null, null))
            .getType());
    assertEquals(
        ServiceException.Type.VALIDATION_ERROR,
        assertThrows(
                BenchmarkTargetsService.BenchmarkTargetsException.class,
                () -> service.updateTargets(List.of(" "), null))
            .getType());
    assertEquals(
        ServiceException.Type.VALIDATION_ERROR,
        assertThrows(
                BenchmarkTargetsService.BenchmarkTargetsException.class,
                () -> service.updateTargets(List.of("ftp://example.com"), null))
            .getType());
    assertEquals(
        ServiceException.Type.VALIDATION_ERROR,
        assertThrows(
                BenchmarkTargetsService.BenchmarkTargetsException.class,
                () -> service.updateTargets(List.of("://bad"), null))
            .getType());

    Path directory = tempDir.resolve("targets-dir");
    Files.createDirectory(directory);
    BenchmarkTargetsService unreadableService =
        new BenchmarkTargetsService(
            pathsConfig(tempDir, tempDir.resolve("compose.env"), directory));

    BenchmarkTargetsService.BenchmarkTargetsException ioEx =
        assertThrows(
            BenchmarkTargetsService.BenchmarkTargetsException.class,
            unreadableService::readTargets);
    assertEquals(ServiceException.Type.IO_ERROR, ioEx.getType());
    assertEquals(
        ServiceException.Type.IO_ERROR,
        assertThrows(
                BenchmarkTargetsService.BenchmarkTargetsException.class,
                () -> unreadableService.updateTargets(List.of("http://one.example"), null))
            .getType());
  }

  @Test
  void fileVersionIsTheSha256OfTheUtf8Content() {
    // Clients keep a version across orchestrator restarts, so the format must stay the same.
    assertEquals(
        "4a99557e4033c3539de2eb65472017cad5f9557f7a0625a09f1c3f6e2ba69c4c", FileVersion.of("é"));
  }

  @Test
  void runPresetServiceListsSupportedPresetsAndSkipsBrokenFiles() throws Exception {
    Path workspace = tempDir.resolve("workspace");
    Path runDir = workspace.resolve(".run");
    Files.createDirectories(runDir);

    Files.writeString(
        runDir.resolve("[build-img] Build Sample.run.xml"),
        """
        <component name="ProjectRunConfigurationManager">
          <configuration default="false" name="[build-img] Build Sample" type="docker-deploy">
            <deployment type="dockerfile">
              <settings>
                <option name="imageTag" value="local/sample:dev"/>
                <option name="sourceFilePath" value="/workspace/services/sample/Dockerfile"/>
              </settings>
            </deployment>
          </configuration>
        </component>
        """);
    Files.writeString(
        runDir.resolve("[multi-cont] Start Stack.run.xml"),
        """
        <component name="ProjectRunConfigurationManager">
          <configuration default="false" name="[multi-cont] Start Stack" type="ShConfigurationType">
            <option name="SCRIPT_TEXT"><![CDATA[
              docker compose --project-directory $PROJECT_DIR$/compose up -d
            ]]></option>
          </configuration>
        </component>
        """);
    Files.writeString(
        runDir.resolve("[single-cont] Unsupported.run.xml"),
        """
        <component name="ProjectRunConfigurationManager">
          <configuration default="false" name="[single-cont] Unsupported" type="ShConfigurationType">
            <option name="SCRIPT_TEXT" value="echo not docker"/>
          </configuration>
        </component>
        """);
    Files.writeString(runDir.resolve("[single-cont] Broken.run.xml"), "<component>");
    Files.writeString(runDir.resolve("ignored.txt"), "ignored");

    RunPresetService service =
        new RunPresetService(
            pathsConfig(
                workspace, workspace.resolve("compose.env"), workspace.resolve("targets.txt")));

    List<RunPreset> presets = service.listPresets();

    assertEquals(2, presets.size());
    assertEquals("build-img", presets.getFirst().category());
    assertEquals("Build Sample", presets.getFirst().title());
    assertEquals(".run/[build-img] Build Sample.run.xml", presets.getFirst().sourceFile());
    assertTrue(
        presets.getFirst().command().startsWith("docker buildx build --load -t local/sample:dev"));

    assertEquals("multi-cont", presets.get(1).category());
    assertEquals("Start Stack", presets.get(1).title());
    assertEquals(
        "docker compose --project-directory " + workspace + "/compose up -d",
        presets.get(1).command());
  }

  @Test
  void runPresetServiceTitlesUnnamedConfigurationsAfterTheirFile() throws Exception {
    Path runDir = Files.createDirectories(tempDir.resolve("unnamed/.run"));
    Files.writeString(
        runDir.resolve("[multi-cont] From File.run.xml"),
        """
        <component name="ProjectRunConfigurationManager">
          <configuration default="false" type="ShConfigurationType">
            <option name="SCRIPT_TEXT" value="docker ps"/>
          </configuration>
        </component>
        """);

    List<RunPreset> presets =
        new RunPresetService(TestProjectPaths.onHost(runDir.getParent().toString())).listPresets();

    assertEquals(List.of("From File"), presets.stream().map(RunPreset::title).toList());
  }

  @Test
  void runPresetServiceReturnsEmptyWhenRunDirectoryIsUnreadable() throws Exception {
    Path runDir = Files.createDirectories(tempDir.resolve("unreadable/.run"));
    assumeTrue(
        runDir.getFileSystem().supportedFileAttributeViews().contains("posix"),
        "needs POSIX permissions");
    Files.setPosixFilePermissions(runDir, PosixFilePermissions.fromString("---------"));
    try {
      assumeFalse(Files.isReadable(runDir), "root can read every directory");
      RunPresetService service =
          new RunPresetService(TestProjectPaths.onHost(runDir.getParent().toString()));
      assertEquals(List.of(), service.listPresets());
    } finally {
      Files.setPosixFilePermissions(runDir, PosixFilePermissions.fromString("rwx------"));
    }
  }

  @Test
  void runPresetServiceReturnsEmptyWhenRunDirectoryIsMissing() {
    RunPresetService service =
        new RunPresetService(
            pathsConfig(
                tempDir.resolve("no-workspace"),
                tempDir.resolve("compose.env"),
                tempDir.resolve("targets.txt")));

    assertEquals(List.of(), service.listPresets());
  }

  @Test
  void runPresetServiceMatchesCategoriesCaseInsensitivelySortsNormalizesAndSkipsBlankCommands()
      throws Exception {
    Path workspace = tempDir.resolve("workspace");
    Path runDir = workspace.resolve(".run");
    Files.createDirectories(runDir);

    Files.writeString(
        runDir.resolve("[MULTI-CONT] z-last.run.xml"),
        """
        <component name="ProjectRunConfigurationManager">
          <configuration default="false" name="[MULTI-CONT] z-last" type="ShConfigurationType">
            <option name="SCRIPT_TEXT" value="docker ps"/>
          </configuration>
        </component>
        """);
    Files.writeString(
        runDir.resolve("[single-cont] A-first.run.xml"),
        """
        <component name="ProjectRunConfigurationManager">
          <configuration default="false" name="[single-cont] A-first" type="ShConfigurationType">
            <option name="SCRIPT_TEXT" value="docker images"/>
          </configuration>
        </component>
        """);
    Files.writeString(
        runDir.resolve("[build-img] Blank.run.xml"),
        """
        <component name="ProjectRunConfigurationManager">
          <configuration default="false" name="Blank" type="ShConfigurationType">
            <option name="SCRIPT_TEXT" value="   " />
          </configuration>
        </component>
        """);
    Files.writeString(runDir.resolve("not-a-preset.run.xml"), "ignored");

    RunPresetService service =
        new RunPresetService(
            pathsConfig(
                workspace, workspace.resolve("compose.env"), workspace.resolve("targets.txt")));

    List<RunPreset> presets = service.listPresets();

    assertEquals(2, presets.size());
    assertEquals("MULTI-CONT", presets.getFirst().category());
    assertEquals("z-last", presets.getFirst().title());
    assertEquals("docker ps", presets.getFirst().command());
    assertEquals("single-cont", presets.get(1).category());
    assertEquals("A-first", presets.get(1).title());
    assertEquals("docker images", presets.get(1).command());
    assertEquals(".run/[single-cont] A-first.run.xml", presets.get(1).sourceFile());
  }

  @Test
  void commandPolicyCoversAdditionalComposeBuildxAndDockerBranches() throws Exception {
    Path workspace = tempDir.resolve("workspace-root");
    Files.createDirectories(workspace.resolve("compose"));

    ProjectPathsConfig paths =
        pathsConfig(
            workspace,
            workspace.resolve("compose/.env"),
            workspace.resolve("config/benchmark-targets.txt"));
    CommandPolicy policy = commandPolicy(paths);

    CommandPolicy.ValidatedCommand compose =
        policy.validate("docker compose --compatibility --project-name demo version");
    assertTrue(compose.argv().contains("--compatibility"));
    assertTrue(compose.argv().contains("--project-name"));

    assertThrows(
        IllegalArgumentException.class, () -> policy.validate("docker compose --env-file version"));
    assertThrows(
        IllegalArgumentException.class,
        () -> policy.validate("docker compose --compatibility=true version"));

    Path dockerfile = workspace.resolve("services/demo/Dockerfile");
    Files.createDirectories(dockerfile.getParent());
    Files.writeString(dockerfile, "FROM scratch\n");
    CommandPolicy.ValidatedCommand buildx =
        policy.validate("docker buildx build -f " + dockerfile + " .");
    assertEquals(
        List.of("docker", "buildx", "build", "-f", dockerfile.toString(), "."), buildx.argv());

    assertThrows(
        IllegalArgumentException.class,
        () ->
            policy.validate(
                "docker buildx build -f " + tempDir.resolve("outside/Dockerfile") + " ."));

    assertEquals(List.of("docker", "images"), policy.validate("docker images").argv());
    assertThrows(
        IllegalArgumentException.class,
        () -> policy.validate("docker compose -f //server/share/docker-compose.yml version"));
    assertThrows(IllegalArgumentException.class, () -> policy.validate("docker unknown"));
  }

  private static ProjectPathsConfig pathsConfig(
      Path workspaceRoot, Path envPath, Path targetsPath) {
    ProjectPathsConfig.Workspace workspace =
        new ProjectPathsConfig.Workspace() {
          @Override
          public String root() {
            return workspaceRoot.toString();
          }

          @Override
          public String compose() {
            return workspaceRoot.resolve("compose").toString();
          }

          @Override
          public String env() {
            return envPath.toString();
          }

          @Override
          public String benchmarkTargets() {
            return targetsPath.toString();
          }
        };

    return new ProjectPathsConfig() {
      @Override
      public Optional<String> containerName() {
        return Optional.empty();
      }

      @Override
      public Workspace workspace() {
        return workspace;
      }
    };
  }

  private static CommandPolicy commandPolicy(ProjectPathsConfig paths) {
    List<CommandGroupValidator> validators =
        List.of(
            new ComposeCommandValidator(paths),
            new BuildxCommandValidator(paths),
            new BuilderCommandValidator(paths));
    return new CommandPolicy(paths, new CommandGroupValidatorRegistry(validators));
  }
}
