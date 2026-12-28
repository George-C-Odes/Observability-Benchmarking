/**
 * Every service the dashboard knows. To add one, add it here.
 *
 * The names are the Compose service names, which the orchestrator also uses for its health checks
 * (`orchestrator.health.services` in its application.yml).
 */

export type HelloEndpoint = 'platform' | 'virtual' | 'reactive';
export type BenchmarkLanguage = 'java' | 'go' | 'python';

type ServiceNames = Readonly<Record<string, readonly HelloEndpoint[]>>;

/** Services that load tests can target. */
export type BenchmarkGroup = {
  kind: 'benchmark';
  label: string;
  language: BenchmarkLanguage;
  /** The color of the framework's badge in the root README.template.md. */
  badgeColor: string;
  /** The endpoints of each service that load tests can call. */
  services: ServiceNames;
};

type SupportGroup = {
  kind: 'observability' | 'utility';
  label: string;
  services: ServiceNames;
};

export type ServiceGroup = BenchmarkGroup | SupportGroup;

/** In the order in which the pages show them. */
export const SERVICE_GROUPS: readonly ServiceGroup[] = [
  {
    kind: 'observability',
    label: 'Observability Stack',
    services: { alloy: [], grafana: [], loki: [], mimir: [], pyroscope: [], tempo: [] },
  },
  {
    kind: 'benchmark',
    label: 'Spring',
    language: 'java',
    badgeColor: '#6DB33F',
    services: {
      'spring-jvm-tomcat-platform': ['platform'],
      'spring-jvm-tomcat-virtual': ['virtual'],
      'spring-jvm-netty': ['reactive'],
      'spring-native-tomcat-platform': ['platform'],
      'spring-native-tomcat-virtual': ['virtual'],
      'spring-native-netty': ['reactive'],
    },
  },
  {
    kind: 'benchmark',
    label: 'Quarkus',
    language: 'java',
    badgeColor: '#6C63FF',
    services: {
      'quarkus-jvm': ['platform', 'virtual', 'reactive'],
      'quarkus-native': ['platform', 'virtual', 'reactive'],
    },
  },
  {
    kind: 'benchmark',
    label: 'Micronaut',
    language: 'java',
    badgeColor: '#1A1A2E',
    services: {
      'micronaut-jvm': ['platform', 'virtual', 'reactive'],
      'micronaut-native': ['platform', 'virtual', 'reactive'],
    },
  },
  {
    kind: 'benchmark',
    label: 'Helidon',
    language: 'java',
    badgeColor: '#008F6B',
    services: {
      'helidon-se-jvm': ['virtual'],
      'helidon-se-native': ['virtual'],
      'helidon-mp-jvm': ['virtual'],
      'helidon-mp-native': ['virtual'],
    },
  },
  {
    kind: 'benchmark',
    label: 'Spark',
    language: 'java',
    badgeColor: '#FF7043',
    services: { 'spark-jvm-platform': ['platform'], 'spark-jvm-virtual': ['virtual'] },
  },
  {
    kind: 'benchmark',
    label: 'Javalin',
    language: 'java',
    badgeColor: '#00AFCF',
    services: { 'javalin-jvm-platform': ['platform'], 'javalin-jvm-virtual': ['virtual'] },
  },
  {
    kind: 'benchmark',
    label: 'Dropwizard',
    language: 'java',
    badgeColor: '#C9A200',
    services: { 'dropwizard-jvm-platform': ['platform'], 'dropwizard-jvm-virtual': ['virtual'] },
  },
  {
    kind: 'benchmark',
    label: 'Vert.x',
    language: 'java',
    badgeColor: '#782A90',
    services: { 'vertx-jvm': ['reactive'] },
  },
  {
    kind: 'benchmark',
    label: 'Pekko',
    language: 'java',
    badgeColor: '#DB2777',
    services: { 'pekko-jvm': ['reactive'] },
  },
  {
    kind: 'benchmark',
    label: 'Go',
    language: 'go',
    badgeColor: '#38BDF8',
    services: { go: ['virtual'] },
  },
  {
    kind: 'benchmark',
    label: 'Django',
    language: 'python',
    badgeColor: '#8B2C3D',
    services: { 'django-platform': ['platform'], 'django-reactive': ['reactive'] },
  },
  {
    kind: 'utility',
    label: 'Utils',
    services: { 'nextjs-dash': [], orchestrator: [], wrk2: [] },
  },
];

export const SERVICE_NAMES: readonly string[] = SERVICE_GROUPS.flatMap((group) =>
  Object.keys(group.services),
);

const GROUP_BY_SERVICE = new Map(
  SERVICE_GROUPS.flatMap((group) => Object.keys(group.services).map((name) => [name, group])),
);

/** Returns undefined for a service that is not in the catalogue. */
export function findServiceGroup(service: string): ServiceGroup | undefined {
  return GROUP_BY_SERVICE.get(service);
}

/** Whether actions are enabled without environment variables. True only for the observability stack. */
export function isServiceActionsDefault(service: string): boolean {
  return findServiceGroup(service)?.kind === 'observability';
}

export type BenchmarkTarget = {
  url: string;
  service: string;
  endpoint: HelloEndpoint;
  group: BenchmarkGroup;
};

/**
 * HTTP is intentional for synthetic /hello/* traffic between trusted Docker services
 * in local benchmark deployments, without credentials or sensitive payloads.
 * TLS would change the measured workload. The user-approved NOSONAR exception
 * below addresses S5332, but suppresses all Sonar findings on its line.
 * Reassess if targets cross untrusted networks or carry credentials or sensitive data.
 */
function targetUrl(service: string, endpoint: HelloEndpoint): string {
  return `http://${service}:8080/hello/${endpoint}`; // NOSONAR -- intentional benchmark HTTP.
}

export const BENCHMARK_TARGETS: readonly BenchmarkTarget[] = SERVICE_GROUPS.filter(
  (group) => group.kind === 'benchmark',
).flatMap((group) =>
  Object.entries(group.services).flatMap(([service, endpoints]) =>
    endpoints.map((endpoint) => ({ url: targetUrl(service, endpoint), service, endpoint, group })),
  ),
);
