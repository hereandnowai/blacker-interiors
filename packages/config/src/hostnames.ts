/**
 * PRD 5: every hostname is exactly one label below the base domain (Universal SSL covers one level).
 * Base domains come from config; no hostname is hardcoded anywhere.
 */
const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export function isOneLevelBelow(hostname: string, baseDomain: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  const b = baseDomain.toLowerCase().replace(/\.$/, "");
  if (!h.endsWith(`.${b}`)) return false;
  const prefix = h.slice(0, -(b.length + 1));
  return label.test(prefix) && !prefix.includes(".");
}

export function hostnameDepth(hostname: string): number {
  return hostname.toLowerCase().replace(/\.$/, "").split(".").length;
}

export function assertOneLevelHostnames(baseDomain: string, hostnames: readonly string[]): void {
  const bad = hostnames.filter((h) => !isOneLevelBelow(h, baseDomain));
  if (bad.length > 0) {
    throw new Error(`Hostnames must be one level below ${baseDomain}: ${bad.join(", ")}`);
  }
}
