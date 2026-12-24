/**
 * Версии Eclipse JDT Language Server.
 *
 * Дистрибутивы лежат на download.eclipse.org в виде p2-репозитория:
 *   https://download.eclipse.org/jdtls/milestones/<version>/
 *     latest.txt              — имя архива последней сборки
 *     jdt-language-server-*.tar.gz
 *
 * Распакованный архив содержит config.ini и plugins/, то есть это
 * готовый standalone-запуск, без p2-обновлений.
 */
import { cachedGet } from "../http.js";
import type { JdtlsRelease } from "../types.js";

const JDTLS_BASE = "https://download.eclipse.org/jdtls";
const MILESTONES = `${JDTLS_BASE}/milestones`;

export type JdtlsMilestone = {
  version: string;
  /** Имя архива в каталоге milestone */
  archiveName: string;
  url: string;
  sha256: string | null;
};

/** Все доступные milestone-версии jdtls, новые сверху. */
export async function fetchJdtlsMilestones(): Promise<JdtlsMilestone[]> {
  const html = await cachedGet(`${MILESTONES}/`, { ttlMs: 24 * 60 * 60 * 1000 });
  const versions = [...html.matchAll(/href='\/jdtls\/milestones\/([0-9][^']*)'/g)]
    .map((m) => m[1]!)
    .filter((v) => /^\d+\.\d+/.test(v))
    .sort(compareNumericDotted);

  return versions
    .map((version) => ({
      version,
      archiveName: `jdt-language-server-${version}.tar.gz`,
      url: `${MILESTONES}/${version}/jdt-language-server-${version}.tar.gz`,
      sha256: null,
    }))
    .reverse();
}

/**
 * Конкретный релиз jdtls с настоящим именем файла сборки.
 * Имя берётся из latest.txt, потому что в сборке есть таймстемп:
 * jdt-language-server-1.61.0-202609031315.tar.gz
 */
export async function fetchJdtlsRelease(version: string): Promise<JdtlsRelease> {
  const base = `${MILESTONES}/${version}`;
  const latestTxt = await cachedGet(`${base}/latest.txt`, { ttlMs: 24 * 60 * 60 * 1000 });
  const archiveName = latestTxt.trim();
  if (!archiveName.endsWith(".tar.gz")) {
    throw new Error(`jdtls ${version}: неожиданное имя архива "${archiveName}"`);
  }
  return {
    version,
    archiveName,
    url: `${base}/${archiveName}`,
    sha256: null,
  };
}

/** Последний milestone jdtls. */
export async function fetchLatestJdtlsRelease(): Promise<JdtlsRelease> {
  const milestones = await fetchJdtlsMilestones();
  const latest = milestones[0];
  if (!latest) {
    throw new Error("Не найдено ни одной milestone-версии jdtls");
  }
  return await fetchJdtlsRelease(latest.version);
}

/** jdtls, на которой стоит завязываться в этой сборке IDE. */
export const PINNED_JDTLS_VERSION = "1.61.0";

function compareNumericDotted(a: string, b: string): number {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
}