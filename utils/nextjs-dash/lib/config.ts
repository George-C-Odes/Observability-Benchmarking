import 'server-only';
import { envString } from '@/lib/env';

/** How the server reaches the orchestrator. The browser never sees these values. */
export const orchestratorConfig = {
  url: envString('ORCH_URL', 'http://localhost:3002'),
  apiKey: envString('ORCH_API_KEY', 'change-me'),
} as const;
