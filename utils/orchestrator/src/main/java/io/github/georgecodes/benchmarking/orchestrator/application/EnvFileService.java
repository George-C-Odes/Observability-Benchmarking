package io.github.georgecodes.benchmarking.orchestrator.application;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import java.io.IOException;
import java.io.Serial;
import java.nio.file.Files;
import java.nio.file.Path;
import lombok.extern.jbosslog.JBossLog;

/**
 * Service for managing environment configuration files. Handles file I/O, validation, and backup
 * operations following the Single Responsibility Principle.
 */
@JBossLog
@ApplicationScoped
public class EnvFileService {
  private static final String HOST_REPO_PREFIX = "HOST_REPO:";

  /** Strongly-typed project-path configuration. */
  private final ProjectPathsConfig paths;

  /**
   * Creates an environment file service.
   *
   * @param paths strongly typed project-path configuration
   */
  @Inject
  public EnvFileService(ProjectPathsConfig paths) {
    this.paths = paths;
  }

  /**
   * Retrieves the content of the environment file.
   *
   * @return EnvFileContent containing the file content and path
   * @throws EnvFileException if file cannot be read
   */
  public EnvFileContent readEnvFile() {
    String envFilePath = paths.workspace().env();
    try {
      Path path = Path.of(envFilePath);

      if (!Files.exists(path)) {
        log.warnf("Environment file not found at: %s", path.toAbsolutePath());
        throw new EnvFileException("Environment file not found", ServiceException.Type.NOT_FOUND);
      }

      String content = Files.readString(path);
      log.infof("Successfully read environment file from: %s", path.toAbsolutePath());

      return new EnvFileContent(
          content,
          path.toAbsolutePath().toString(),
          FileVersion.of(content),
          isHostRepoSet(content));
    } catch (IOException e) {
      log.errorf(e, "Failed to read environment file: %s", envFilePath);
      throw new EnvFileException(
          "Failed to read environment file: " + e.getMessage(), ServiceException.Type.IO_ERROR, e);
    }
  }

  /**
   * Updates the environment file with new content. Automatically creates a timestamped backup
   * before modification. Synchronized, so that of two updates based on the same version only one
   * succeeds.
   *
   * @param newContent the new content to write
   * @param expectedVersion the version this update is based on, or {@code null} to overwrite any
   * @return EnvFileUpdate result containing success message and backup filename
   * @throws EnvFileException if file cannot be updated
   */
  public synchronized EnvFileUpdate updateEnvFile(String newContent, String expectedVersion) {
    validateContent(newContent);
    String envFilePath = paths.workspace().env();

    try {
      Path path = Path.of(envFilePath);

      if (!Files.exists(path)) {
        log.warnf("Environment file not found at: %s", path.toAbsolutePath());
        throw new EnvFileException("Environment file not found", ServiceException.Type.NOT_FOUND);
      }

      if (FileVersion.isStale(expectedVersion, Files.readString(path))) {
        throw new EnvFileException(
            "The file was changed after it was loaded. Reload it, then make your changes again.",
            ServiceException.Type.CONFLICT);
      }

      // Create backup
      String backupFilename = createBackup(path);

      // Write new content
      Files.writeString(path, newContent);
      log.infof("Successfully updated environment file: %s", path.toAbsolutePath());

      return new EnvFileUpdate(
          "Environment file updated successfully", backupFilename, FileVersion.of(newContent));
    } catch (IOException e) {
      log.errorf(e, "Failed to update environment file: %s", envFilePath);
      throw new EnvFileException(
          "Failed to update environment file: " + e.getMessage(),
          ServiceException.Type.IO_ERROR,
          e);
    }
  }

  /**
   * Validates environment file content.
   *
   * @param content the content to validate
   * @throws EnvFileException if content is invalid
   */
  private void validateContent(String content) {
    if (content == null || content.isEmpty()) {
      throw new EnvFileException("Content cannot be empty", ServiceException.Type.VALIDATION_ERROR);
    }
  }

  /** Says whether the file sets HOST_REPO, which the scripts need, to something. */
  private static boolean isHostRepoSet(String content) {
    return content
        .lines()
        .map(String::strip)
        .anyMatch(line ->
            line.startsWith(HOST_REPO_PREFIX)
                && !line.substring(HOST_REPO_PREFIX.length()).isBlank());
  }

  /**
   * Creates a timestamped backup of the given file.
   *
   * @param originalPath the path to the file to backup
   * @return the filename of the created backup
   * @throws IOException if backup creation fails
   */
  private String createBackup(Path originalPath) throws IOException {
    Path backupPath = TimestampedBackupFile.create(originalPath);
    log.infof("Created backup: %s", backupPath.toAbsolutePath());
    Path backupFileName = backupPath.getFileName();
    if (backupFileName == null) {
      throw new IOException("Backup file name could not be determined for: " + backupPath);
    }
    return backupFileName.toString();
  }

  /**
   * Immutable record representing environment file content.
   *
   * @param content the file content
   * @param absolutePath the absolute path to the file
   * @param version identifies this content; send it back with an update
   * @param hostRepoSet whether HOST_REPO has a value, without which no script can run
   */
  public record EnvFileContent(
      String content,
      @JsonProperty("path") String absolutePath,
      String version,
      boolean hostRepoSet) {}

  /**
   * Immutable record representing the result of an environment file update.
   *
   * @param message success message
   * @param backupFilename the filename of the backup created
   * @param version identifies the content after the update
   */
  public record EnvFileUpdate(
      String message, @JsonProperty("backup") String backupFilename, String version) {}

  /** Exception thrown when environment file operations fail. */
  public static class EnvFileException extends ServiceException {

    @Serial private static final long serialVersionUID = 1L;

    /**
     * Creates an environment file exception without an underlying cause.
     *
     * @param message the error message
     * @param type the service error type
     */
    public EnvFileException(String message, ServiceException.Type type) {
      super(message, type);
    }

    /**
     * Creates an environment file exception with an underlying cause.
     *
     * @param message the error message
     * @param type the service error type
     * @param cause the underlying cause
     */
    public EnvFileException(String message, ServiceException.Type type, Throwable cause) {
      super(message, type, cause);
    }
  }
}
