export interface Source {
  name: string;
  secret: string;
  targetUrl: string;
}

export interface Config {
  port: number;
  adminToken: string;
  sources: Map<string, Source>;
}

const MIN_SECRET_LENGTH = 16;

/** 비밀값은 설정 파일이 아니라 환경 변수에서 읽는다. */
export function loadConfig(fileText: string, env: Record<string, string | undefined>): Config {
  const file = asObject(JSON.parse(fileText), "설정");

  const port = file["port"];
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("port는 1~65535의 정수여야 합니다");
  }
  if (!Array.isArray(file["sources"]) || file["sources"].length === 0) {
    throw new Error("sources가 하나 이상 있어야 합니다");
  }

  const sources = new Map<string, Source>();
  for (const entry of file["sources"]) {
    const source = readSource(asObject(entry, "sources 항목"), env);
    if (sources.has(source.name)) throw new Error(`이름이 겹치는 source: ${source.name}`);
    sources.set(source.name, source);
  }
  return { port, adminToken: readSecret("ADMIN_TOKEN", env), sources };
}

function readSource(
  entry: Record<string, unknown>,
  env: Record<string, string | undefined>,
): Source {
  const { name, secretEnv, targetUrl } = entry;
  if (typeof name !== "string" || !/^[a-z0-9-]{1,50}$/.test(name)) {
    throw new Error("source 이름은 영문 소문자, 숫자, -만 쓸 수 있습니다");
  }
  if (typeof secretEnv !== "string") throw new Error(`${name}: secretEnv가 필요합니다`);
  if (typeof targetUrl !== "string" || !/^https?:$/.test(new URL(targetUrl).protocol)) {
    throw new Error(`${name}: targetUrl은 http 또는 https 주소여야 합니다`);
  }
  return { name, secret: readSecret(secretEnv, env), targetUrl };
}

function readSecret(name: string, env: Record<string, string | undefined>): string {
  const value = env[name] ?? "";
  if (value.length < MIN_SECRET_LENGTH) {
    throw new Error(`환경 변수 ${name}은 ${MIN_SECRET_LENGTH}자 이상이어야 합니다`);
  }
  return value;
}

function asObject(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${label}은 객체여야 합니다`);
  }
  return value as Record<string, unknown>;
}
