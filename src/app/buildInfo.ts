const version = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.2.0';
const commit = typeof __GIT_SHA__ !== 'undefined' ? __GIT_SHA__ : 'dev';
const builtAt =
  typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : new Date(0).toISOString();

export const BUILD_INFO = {
  version,
  commit,
  builtAt,
  label: `v${version} (${commit})`,
  shortLabel: `v${version}·${commit}`,
} as const;

export function logBuildVersion(): void {
  console.info(`[YOKO] ${BUILD_INFO.label} built ${BUILD_INFO.builtAt}`);
}
