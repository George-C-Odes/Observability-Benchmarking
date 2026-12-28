package io.github.georgecodes.benchmarking.orchestrator.resource;

import io.github.georgecodes.benchmarking.orchestrator.api.JobEvent;
import io.github.georgecodes.benchmarking.orchestrator.api.JobStatusResponse;
import io.github.georgecodes.benchmarking.orchestrator.api.RunRequest;
import io.github.georgecodes.benchmarking.orchestrator.api.RunResponse;
import io.github.georgecodes.benchmarking.orchestrator.application.CommandPolicy;
import io.github.georgecodes.benchmarking.orchestrator.application.JobManager;
import io.github.georgecodes.benchmarking.orchestrator.security.RequireOrchestratorAuth;
import io.smallrye.mutiny.Multi;
import jakarta.ws.rs.BadRequestException;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.HeaderParam;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.PathParam;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.QueryParam;
import jakarta.ws.rs.core.Context;
import jakarta.ws.rs.core.HttpHeaders;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.sse.OutboundSseEvent;
import jakarta.ws.rs.sse.Sse;
import java.util.UUID;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.eclipse.microprofile.openapi.annotations.enums.SecuritySchemeType;
import org.eclipse.microprofile.openapi.annotations.media.Content;
import org.eclipse.microprofile.openapi.annotations.media.ExampleObject;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.eclipse.microprofile.openapi.annotations.parameters.RequestBody;
import org.eclipse.microprofile.openapi.annotations.responses.APIResponse;
import org.eclipse.microprofile.openapi.annotations.security.SecurityRequirement;
import org.eclipse.microprofile.openapi.annotations.security.SecurityScheme;

/**
 * REST resource for orchestrating command execution. Provides endpoints for running commands,
 * retrieving job status, and streaming events. Delegates business logic to {@link CommandPolicy}
 * and {@link JobManager}.
 */
@Path("/v1")
@Consumes(MediaType.APPLICATION_JSON)
@Produces(MediaType.APPLICATION_JSON)
@RequiredArgsConstructor
@SecurityScheme(
    securitySchemeName = "orchestratorAuth",
    type = SecuritySchemeType.HTTP,
    scheme = "bearer",
    bearerFormat = "API-Key")
public class OrchestratorResource {

  /** Event IDs issued by this service; the length keeps them within a {@code long}. */
  private static final Pattern EVENT_ID = Pattern.compile("\\d{1,18}");

  /** Service for command validation and policy enforcement. */
  private final CommandPolicy policy;

  /** Service for managing job execution and lifecycle. */
  private final JobManager jobs;

  /**
   * Submits a command for asynchronous execution.
   *
   * @param req the run request containing the command
   * @return run response with job ID
   * @throws BadRequestException if command is invalid
   */
  @POST
  @Path("/run")
  @RequireOrchestratorAuth
  @SecurityRequirement(name = "orchestratorAuth")
  @RequestBody(
      content =
          @Content(
              mediaType = "application/json",
              schema = @Schema(implementation = RunRequest.class),
              examples = @ExampleObject(name = "default", value = "{\"command\":\"docker ps\"}")))
  public RunResponse run(RunRequest req) {
    if (req == null || req.command() == null || req.command().isBlank()) {
      throw new BadRequestException("command is required");
    }
    var validated = policy.validate(req.command());
    String runId = req.runId();
    UUID id = jobs.submit(validated, runId);
    return new RunResponse(id, runId);
  }

  /**
   * Retrieves the status of a job.
   *
   * @param id the job ID
   * @param runId the optional dashboard run identifier used for stale-run protection
   * @return job status response
   */
  @GET
  @Path("/jobs/{id}")
  public JobStatusResponse status(@PathParam("id") UUID id, @QueryParam("runId") String runId) {
    jobs.validateRunId(id, runId);
    return JobStatusResponse.from(jobs.status(id));
  }

  /**
   * Streams job events via Server-Sent Events. Each event has an ID, so a client that reconnects
   * can ask for only the events it missed.
   *
   * @param id the job ID
   * @param runId the optional dashboard run identifier used for stale-run protection
   * @param lastEventId the ID of the last event received; missing or invalid replays everything
   * @param sse the factory for outgoing events
   * @return multi stream of job events
   */
  @GET
  @Path("/jobs/{id}/events")
  @Produces(MediaType.SERVER_SENT_EVENTS)
  @APIResponse(
      responseCode = "200",
      description = "Job events; each has a numeric SSE ID",
      content =
          @Content(
              mediaType = MediaType.SERVER_SENT_EVENTS,
              schema = @Schema(implementation = JobEvent.class)))
  public Multi<OutboundSseEvent> events(
      @PathParam("id") UUID id,
      @QueryParam("runId") String runId,
      @HeaderParam(HttpHeaders.LAST_EVENT_ID_HEADER) String lastEventId,
      @Context Sse sse) {
    jobs.validateRunId(id, runId);
    return jobs.events(id, parseEventId(lastEventId))
        .map(event ->
            sse.newEventBuilder()
                .id(String.valueOf(event.sequence()))
                .mediaType(MediaType.APPLICATION_JSON_TYPE)
                .data(JobEvent.from(event))
                .build());
  }

  /**
   * Reads the resume position sent by a reconnecting client.
   *
   * @param lastEventId the raw header value
   * @return the sequence to resume after, or 0 to replay everything
   */
  private static long parseEventId(String lastEventId) {
    return lastEventId != null && EVENT_ID.matcher(lastEventId).matches()
        ? Long.parseLong(lastEventId)
        : 0;
  }
}
