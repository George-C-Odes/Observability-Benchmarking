/** Methods that cannot change state, so any site may trigger them. */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Methods whose handlers read a request body. */
const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH']);

/** `nextjs-dash` is the Compose service name, used by the orchestrator's health probe. */
const ALLOWED_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', 'nextjs-dash']);

type GuardedRequest = {
  method: string;
  headers: Pick<Headers, 'get'>;
};

export type RequestRejection = {
  status: 403 | 415;
  error: string;
  details: string;
};

/**
 * Blocks DNS rebinding, where a hostile domain starts resolving to 127.0.0.1.
 * The browser then treats that site as the dashboard's own origin, so only the
 * Host header still gives it away.
 */
export function isAllowedHost(host: string | null): boolean {
  const hostname = host ? URL.parse(`http://${host}`)?.hostname : undefined;
  return hostname !== undefined && ALLOWED_HOSTNAMES.has(hostname);
}

function isSameOrigin(headers: GuardedRequest['headers']): boolean {
  // Browsers set Sec-Fetch-Site themselves and pages cannot forge it. `same-site`
  // is refused on purpose: every other port on localhost counts as same-site.
  const site = headers.get('sec-fetch-site');
  if (site) return site === 'same-origin' || site === 'none';

  // Browsers omit Fetch Metadata on plain-HTTP hosts other than localhost, but
  // still send Origin. Clients that send neither header are not browsers.
  const origin = headers.get('origin');
  if (!origin) return true;
  return URL.parse(origin)?.host === headers.get('host');
}

function isJson(headers: GuardedRequest['headers']): boolean {
  const mediaType = headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  return mediaType === 'application/json';
}

/**
 * Refuses state-changing requests that another site could have made.
 *
 * The dashboard adds the orchestrator key to whatever it forwards, so without
 * this check any page open in the user's browser could run commands through it.
 *
 * @returns the rejection to send, or null when the request may proceed
 */
export function checkUnsafeRequest({ method, headers }: GuardedRequest): RequestRejection | null {
  if (SAFE_METHODS.has(method)) return null;

  if (!isSameOrigin(headers)) {
    return {
      status: 403,
      error: 'cross_origin_request',
      details: 'State-changing requests must come from the dashboard itself.',
    };
  }

  // HTML forms and `no-cors` fetches cannot send this type without a preflight.
  if (BODY_METHODS.has(method) && !isJson(headers)) {
    return {
      status: 415,
      error: 'unsupported_media_type',
      details: 'Send the request body as application/json.',
    };
  }

  return null;
}
