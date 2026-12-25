// Display names of opentide's platform ids. Unknown ids show as they are. vscode-free.

interface PlatformName {
  /** In trees and badges. */
  readonly short: string;
  /** The product's name, in the Platforms view and the pickers. */
  readonly long: string;
  /** The query languages opentide checks offline or on a tenant, for the wizard's badges. */
  readonly languages?: string;
}

const NAMES: Readonly<Record<string, PlatformName>> = {
  sentinel: { short: "Sentinel", long: "Microsoft Sentinel", languages: "KQL" },
  microsoft_defender: { short: "Defender", long: "Microsoft Defender", languages: "KQL" },
  splunk: { short: "Splunk", long: "Splunk Enterprise Security", languages: "SPL" },
  elastic: { short: "Elastic", long: "Elastic Security", languages: "ES|QL, EQL, KQL, Lucene" },
  crowdstrike: { short: "CrowdStrike", long: "CrowdStrike Falcon", languages: "CQL" },
  sentinel_one: { short: "SentinelOne", long: "SentinelOne", languages: "S1QL" },
  carbon_black_cloud: { short: "Carbon Black", long: "Carbon Black Cloud", languages: "Lucene" },
  harfanglab: { short: "HarfangLab", long: "HarfangLab", languages: "YARA, Sigma" },
  sysdig: { short: "Sysdig", long: "Sysdig Secure", languages: "Falco" },
  bitdefender: { short: "Bitdefender", long: "Bitdefender GravityZone", languages: "YARA" },
  graylog: { short: "Graylog", long: "Graylog", languages: "Lucene" },
  exabeam: { short: "Exabeam", long: "Exabeam New-Scale SIEM", languages: "Exabeam query language" },
  google_secops: { short: "Google SecOps", long: "Google Security Operations", languages: "YARA-L" },
  datadog: { short: "Datadog", long: "Datadog Cloud SIEM", languages: "Datadog search" },
};

/** Every platform opentide has, in the order the pickers list them. */
export const PLATFORM_IDS: readonly string[] = Object.keys(NAMES);

export function platformName(id: string): PlatformName {
  return NAMES[id] ?? { short: id, long: id };
}

/** `microsoft_defender` → `--microsoft-defender`: the flag `setup platforms` takes. */
export function platformFlag(id: string): string {
  return `--${id.replaceAll("_", "-")}`;
}

/** The platform's configuration file, relative to the workspace. */
export function platformToml(id: string): string {
  return `.opentide/configurations/platforms/${id}.toml`;
}
