import { getSettings, setSetting } from "./settings";

export const CREDENTIAL_FIELDS = [
  { name: "huaweiClientId", key: "credentials.huawei.clientId", env: "HUAWEI_AGC_CLIENT_ID", label: "Huawei client ID", secret: false },
  { name: "huaweiClientSecret", key: "credentials.huawei.clientSecret", env: "HUAWEI_AGC_CLIENT_SECRET", label: "Huawei client secret", secret: true },
  { name: "vmosAccessKeyId", key: "credentials.vmos.accessKeyId", env: "VMOSCLOUD_ACCESS_KEY_ID", label: "VMOS access key ID", secret: false },
  { name: "vmosSecretAccessKey", key: "credentials.vmos.secretAccessKey", env: "VMOSCLOUD_SECRET_ACCESS_KEY", label: "VMOS secret access key", secret: true },
  { name: "vmosPadCode", key: "credentials.vmos.padCode", env: "VMOSCLOUD_PAD_CODE", label: "VMOS pad code", secret: false },
  { name: "vmosHost", key: "credentials.vmos.host", env: "VMOSCLOUD_HOST", label: "VMOS host", secret: false },
  { name: "appetizeToken", key: "credentials.appetize.token", env: "APPETIZE_API_TOKEN", label: "Appetize API token", secret: true },
  { name: "duckcodingTextKey", key: "ai.key.duckcoding.text", env: "DUCKCODING_TEXT_API_KEY", label: "DuckCoding text API key", secret: true },
  { name: "duckcodingImageKey", key: "ai.key.duckcoding.image", env: "DUCKCODING_IMAGE_API_KEY", label: "DuckCoding image API key", secret: true },
  { name: "openaiApiKey", key: "credentials.openai.apiKey", env: "OPENAI_API_KEY", label: "OpenAI API key", secret: true },
  { name: "openaiModel", key: "credentials.openai.model", env: "OPENAI_MODEL", label: "OpenAI text model", secret: false },
  { name: "openaiImageModel", key: "credentials.openai.imageModel", env: "OPENAI_IMAGE_MODEL", label: "OpenAI image model", secret: false },
] as const;

export type CredentialName = (typeof CREDENTIAL_FIELDS)[number]["name"];
export type RuntimeCredentials = Record<CredentialName, string | null>;

export async function getRuntimeCredentials(): Promise<RuntimeCredentials> {
  const saved = await getSettings(CREDENTIAL_FIELDS.map((field) => field.key));
  return Object.fromEntries(CREDENTIAL_FIELDS.map((field) => [
    field.name,
    saved[field.key]?.trim() || process.env[field.env]?.trim() || null,
  ])) as RuntimeCredentials;
}

export async function getCredentialsView() {
  const saved = await getSettings(CREDENTIAL_FIELDS.map((field) => field.key));
  return CREDENTIAL_FIELDS.map((field) => {
    const dbValue = saved[field.key]?.trim();
    const envValue = process.env[field.env]?.trim();
    return {
      name: field.name,
      label: field.label,
      secret: field.secret,
      value: field.secret ? "" : (dbValue || envValue || ""),
      configured: Boolean(dbValue || envValue),
      source: dbValue ? "database" : envValue ? "environment" : "none",
    };
  });
}

export async function updateCredentials(input: unknown): Promise<void> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid credentials payload");
  const values = input as Record<string, unknown>;
  const allowed = new Map(CREDENTIAL_FIELDS.map((field) => [field.name, field]));
  for (const key of Object.keys(values)) if (!allowed.has(key as CredentialName)) throw new Error(`Unknown credential field: ${key}`);
  await Promise.all(CREDENTIAL_FIELDS.map(async (field) => {
    const raw = values[field.name];
    if (raw === undefined || raw === null) return;
    if (typeof raw !== "string") throw new Error(`${field.label} must be a string`);
    const value = raw.trim();
    // Empty values intentionally mean "keep existing", especially for secrets.
    if (value) await setSetting(field.key, value);
  }));
}
