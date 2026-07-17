const PACKAGE_RE = /^[a-zA-Z][\w]*(?:\.[a-zA-Z][\w]*)+$/;

export function parsePackageLines(input: string): string[] {
  const seen = new Set<string>();
  const packages = input
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((pkg) => {
      if (seen.has(pkg)) return false;
      seen.add(pkg);
      return true;
    });
  return packages;
}

export function validatePackageName(packageName: string): string | null {
  if (!PACKAGE_RE.test(packageName)) return "Package name must be dot-separated Java identifiers.";
  if (!packageName.startsWith("com.")) return "Package name must start with com.";
  const projectName = deriveProjectName(packageName);
  if (!projectName) return "Package name must include a segment after com.";
  return null;
}

export function deriveProjectName(packageName: string): string {
  const parts = packageName.split(".");
  return parts[0] === "com" && parts[1] ? parts[1] : "";
}

export type AppsAdsMode = "APP_ONLY" | "ADS_ONLY" | "BOTH";
