package io.github.georgecodes.benchmarking.orchestrator.application.job;

import io.github.georgecodes.benchmarking.orchestrator.application.ServiceException;
import java.io.Serial;
import java.util.UUID;

/** Raised when a job is unknown, for example because the orchestrator restarted. */
public class JobNotFoundException extends ServiceException {

  @Serial private static final long serialVersionUID = 1L;

  /**
   * Creates a job-not-found exception.
   *
   * @param jobId the unknown job identifier
   */
  public JobNotFoundException(UUID jobId) {
    super("Unknown jobId: " + jobId, Type.NOT_FOUND);
  }
}
