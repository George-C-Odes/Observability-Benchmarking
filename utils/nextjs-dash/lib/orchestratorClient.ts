/**
 * Shared HTTP client for communicating with the Quarkus orchestrator service.
 * Provides reusable methods for common operations following DRY principle.
 */

import 'server-only';
import { orchestratorConfig } from './config';
import {
  OrchestratorError,
  OrchestratorUnavailableError,
  readOrchestratorError,
} from './orchestratorError';
import { getRequestId } from './requestContext';

const DEFAULT_TIMEOUT_MS = 10_000;
/** Job lookups are answered from memory, so a slow answer means trouble upstream. */
const JOB_STATUS_TIMEOUT_MS = 5_000;
/** The orchestrator probes services in batches, each up to ORCH_HEALTH_TIMEOUT_MS (10 s). */
const HEALTH_TIMEOUT_MS = 90_000;

/**
 * TypeScript interfaces for type safety
 */
export interface JobStatus {
  jobId: string;
  status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELED';
  createdAt?: string;
  startedAt?: string;
  finishedAt?: string;
  exitCode?: number;
  lastLine?: string;
}

interface CommandPreset {
  title: string;
  command: string;
  category: string;
  sourceFile: string;
}

/**
 * Identifies the content of a file. An update that sends one gets 409 if the file changed
 * since; an update without one overwrites any such change.
 */
interface FileVersion {
  version?: string;
}

interface EnvFileContent extends FileVersion {
  content: string;
}

interface BenchmarkTargetsContent extends FileVersion {
  urls: string[];
  path?: string;
}

type RequestOptions = {
  /** Sent as JSON. A request with a body is a write, which needs the API key. */
  body?: unknown;
  timeoutMs?: number;
};

/** @throws OrchestratorError or OrchestratorUnavailableError, which `withApiRoute` translates */
async function request<T>(
  method: 'GET' | 'POST',
  endpoint: string,
  { body, timeoutMs = DEFAULT_TIMEOUT_MS }: RequestOptions = {},
): Promise<T> {
  const operation = `${method} ${endpoint}`;
  const requestId = getRequestId();
  const isWrite = body !== undefined;

  try {
    const response = await fetch(`${orchestratorConfig.url}${endpoint}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(requestId ? { 'X-Request-Id': requestId } : {}),
        ...(isWrite ? { Authorization: `Bearer ${orchestratorConfig.apiKey}` } : {}),
      },
      ...(isWrite ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw await readOrchestratorError(operation, response);
    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof OrchestratorError) throw error;
    throw new OrchestratorUnavailableError(operation, error);
  }
}

/**
 * Submit a command for execution
 */
export async function submitCommand(command: string): Promise<{ jobId: string }> {
  return request('POST', '/v1/run', { body: { command } });
}

/**
 * Submit a command for execution with an optional runId.
 */
export async function submitCommandWithRunId(
  command: string,
  runId: string | null,
): Promise<{ jobId: string; runId?: string | null }> {
  const body: { command: string; runId?: string } = { command };
  if (runId) body.runId = runId;
  return request('POST', '/v1/run', { body });
}

/**
 * Get job status by jobId and runId. Pass a jobId that `normalizeJobId` accepted,
 * because it becomes part of the upstream path.
 */
export async function getJobStatusWithRunId(
  jobId: string,
  runId: string | null,
): Promise<JobStatus> {
  const suffix = runId ? `?runId=${encodeURIComponent(runId)}` : '';
  return request('GET', `/v1/jobs/${jobId}${suffix}`, { timeoutMs: JOB_STATUS_TIMEOUT_MS });
}

/**
 * Get command presets from the orchestrator
 */
export async function getCommandPresets(): Promise<CommandPreset[]> {
  return request('GET', '/v1/commands');
}

/**
 * Get environment file content
 */
export async function getEnvFile(): Promise<EnvFileContent> {
  return request('GET', '/v1/env');
}

/**
 * Update environment file content
 */
export async function updateEnvFile(content: string, version?: string): Promise<FileVersion> {
  return request('POST', '/v1/env', { body: { content, version } });
}

/**
 * Get benchmark target URLs
 */
export async function getBenchmarkTargets(): Promise<BenchmarkTargetsContent> {
  return request('GET', '/v1/benchmark-targets');
}

/**
 * Update benchmark target URLs
 */
export async function updateBenchmarkTargets(
  urls: string[],
  version?: string,
): Promise<FileVersion> {
  return request('POST', '/v1/benchmark-targets', { body: { urls, version } });
}

/**
 * Get the health of one service, or of all of them
 */
export async function getServiceHealth(service: string | null): Promise<unknown> {
  const suffix = service ? `?service=${encodeURIComponent(service)}` : '';
  return request('GET', `/v1/health${suffix}`, { timeoutMs: HEALTH_TIMEOUT_MS });
}
