/**
 * Анализ JAR (плагины/моды), декомпиляция, scaffolding аддона.
 */

import { spawn } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, extname } from "node:path";
import { paths } from "@mc-ide/core";
import { randomUUID } from "node:crypto";
import { existsSync, createWriteStream } from "node:fs";
import { app } from "electron";
import https from "node:https";
import http from "node:http";

export type JarAnalysis = {
  jarPath: string;
  manifest?: Record<string, string>;
  pluginYml?: Record<string, unknown>;
  paperPluginYml?: Record<string, unknown>;
  fabricModJson?: Record<string, unknown>;
  neoforgeModsToml?: Record<string, unknown>;
  mainClass?: string | null;
  packages: string[];
  classes: string[];
  resources: string[];
};

function isZip(file: string): boolean {
  return extname(file).toLowerCase() === ".jar" || extname(file).toLowerCase() === ".zip";
}



async function listJarEntries(jarPath: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const proc = spawn("jar", ["tf", jarPath], { windowsHide: true });
    let out = "";
    let err = "";
    proc.stdout.on("data", (d) => (out += d.toString()));
    proc.stderr.on("data", (d) => (err += d.toString()));
    proc.on("close", (code) => {
      if (code !== 0) {
        // Попробуем альтернативу - unzip -l если есть, иначе просто ошибку
        return reject(new Error(err || `Не удалось прочитать JAR. Убедитесь, что установлен JDK (команда jar доступна). Код: ${code}`));
      }
      const lines = out.split(/\r?\n/).filter((l) => l.trim() !== "");
      resolve(lines);
    });
    proc.on("error", (e) => reject(new Error(`Команда jar не найдена. Установите JDK или убедитесь, что jar в PATH. Ошибка: ${e.message}`)));
  });
}

function parseManifest(text: string): Record<string, string> {
  const res: Record<string, string> = {};
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.trim() === "") continue;
    if (line.match(/^[A-Za-z0-9-]+\s*:/)) {
      const idx = line.indexOf(":");
      const key = line.slice(0, idx).trim();
      let val = line.slice(idx + 1).trim();
      // continuation
      let j = i + 1;
      while (j < lines.length && lines[j]!.startsWith(" ")) {
        val += lines[j]!.slice(1);
        j++;
      }
      i = j - 1;
      res[key] = val;
    }
  }
  return res;
}

async function readJarFile(jarPath: string, entry: string): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const proc = spawn("jar", ["xf", jarPath, entry], { cwd: paths.cache, windowsHide: true });
    proc.on("close", async (code) => {
      if (code !== 0) return resolve(null);
      try {
        const p = join(paths.cache, entry);
        const buf = await readFile(p);
        resolve(buf);
      } catch {
        resolve(null);
      }
    });
    proc.on("error", () => resolve(null));
  });
}

export async function analyzeJar(jarPath: string): Promise<JarAnalysis> {
  if (!isZip(jarPath)) throw new Error("Файл должен быть .jar");
  const entries = await listJarEntries(jarPath);
  const classes: string[] = [];
  const resources: string[] = [];
  const packages = new Set<string>();
  let mainClass: string | null = null;
  let manifest: Record<string, string> | undefined;
  let pluginYml: Record<string, unknown> | undefined;
  let paperPluginYml: Record<string, unknown> | undefined;
  let fabricModJson: Record<string, unknown> | undefined;
  let neoforgeModsToml: Record<string, unknown> | undefined;

  for (const e of entries) {
    if (e.endsWith("/")) continue;
    if (e.endsWith(".class")) {
      const without = e.replace(/\.class$/, "").replace(/\//g, ".");
      classes.push(without);
      const parts = without.split(".");
      if (parts.length > 1) {
        parts.pop();
        packages.add(parts.join("."));
      }
    } else {
      resources.push(e);
    }
  }

  // Read manifest
  try {
    const mf = await readJarFile(jarPath, "META-INF/MANIFEST.MF");
    if (mf) {
      manifest = parseManifest(mf.toString("utf8"));
      if (manifest["Main-Class"]) mainClass = manifest["Main-Class"];
      else if (manifest["Main-Class "]) mainClass = manifest["Main-Class "];
    }
  } catch {}

  // plugin.yml
  try {
    const py = await readJarFile(jarPath, "plugin.yml");
    if (py) {
      pluginYml = { raw: py.toString("utf8") };
    }
  } catch {}
  try {
    const ppy = await readJarFile(jarPath, "paper-plugin.yml");
    if (ppy) {
      paperPluginYml = { raw: ppy.toString("utf8") };
      if (!pluginYml) pluginYml = paperPluginYml as any;
    }
  } catch {}
  try {
    const fmj = await readJarFile(jarPath, "fabric.mod.json");
    if (fmj) fabricModJson = JSON.parse(fmj.toString("utf8"));
  } catch {}
  // neoforge mods.toml (older/newer variants)
  try {
    const mt = await readJarFile(jarPath, "META-INF/mods.toml") || await readJarFile(jarPath, "META-INF/neoforge.mods.toml");
    if (mt) {
      neoforgeModsToml = { raw: mt.toString("utf8") };
    }
  } catch {}

  return {
    jarPath,
    manifest,
    pluginYml,
    paperPluginYml,
    fabricModJson,
    neoforgeModsToml,
    mainClass,
    packages: Array.from(packages).sort(),
    classes: classes.sort(),
    resources: resources.sort(),
  };
}

/** User-Agent с реальной версией приложения, а не зашитой строкой. */
function userAgent(): string {
  try {
    return `mc-ide/${app.getVersion()}`;
  } catch {
    return "mc-ide";
  }
}

function getToolsDir(): string {
  try {
    const base = app?.getPath ? app.getPath("userData") : join(process.env.APPDATA || process.env.HOME || process.cwd(), "mc-ide");
    return join(base, "tools");
  } catch {
    return join(process.cwd(), ".mcide", "tools");
  }
}

export function downloadFile(url: string, dest: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const client = url.startsWith("https") ? https : http;
    const file = createWriteStream(dest);
    const request = client.get(url, { headers: { "User-Agent": userAgent() } }, (response) => {
      if (response.statusCode && response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        try { file.close(); } catch {}
        downloadFile(response.headers.location, dest).then(resolve).catch(reject);
        return;
      }
      if (response.statusCode !== 200) {
        try { file.close(); } catch {}
        reject(new Error(`Не удалось скачать ${url}: ${response.statusCode}`));
        return;
      }
      response.pipe(file);
      file.on("finish", () => file.close(() => resolve()));
    });
    request.on("error", (err) => {
      try { file.close(); } catch {}
      reject(err);
    });
  });
}

async function ensureDecompiler(decompiler: "vineflower" | "cfr"): Promise<string | null> {
  const toolsDir = getToolsDir();
  await mkdir(toolsDir, { recursive: true });
  if (decompiler === "vineflower") {
    const jarPath = join(toolsDir, "vineflower.jar");
    if (existsSync(jarPath)) return jarPath;
    // Try common locations or download from Maven Central mirror
    try {
      const url = "https://repo1.maven.org/maven2/org/vineflower/vineflower/1.10.1/vineflower-1.10.1.jar";
      await downloadFile(url, jarPath);
      if (existsSync(jarPath)) return jarPath;
    } catch {}
    return null;
  } else if (decompiler === "cfr") {
    const jarPath = join(toolsDir, "cfr.jar");
    if (existsSync(jarPath)) return jarPath;
    try {
      const url = "https://www.benf.org/other/cfr/cfr-0.152.jar";
      await downloadFile(url, jarPath);
      if (existsSync(jarPath)) return jarPath;
    } catch {}
    return null;
  }
  return null;
}

export async function decompileJar(
  jarPath: string,
  outDir?: string,
  decompiler: "vineflower" | "cfr" = "vineflower",
): Promise<{ outDir: string; files: string[] }> {
  const base = outDir || join(process.cwd(), ".mcide", "external", basename(jarPath).replace(/\.jar$/i, "") + "-" + randomUUID().slice(0, 8));
  await mkdir(base, { recursive: true });

  const decompilerJar = await ensureDecompiler(decompiler);
  if (decompilerJar && existsSync(decompilerJar)) {
    try {
      await new Promise<void>((resolve, reject) => {
        const proc = spawn("java", ["-jar", decompilerJar, jarPath, base], { windowsHide: true });
        let err = "";
        proc.stderr.on("data", (d) => (err += d.toString()));
        proc.on("close", (code) => {
          if (code === 0) resolve();
          else reject(new Error(err || `Декомпиляция завершилась с кодом ${code}`));
        });
        proc.on("error", reject);
      });
      const files: string[] = [];
      async function walk(dir: string) {
        const ents = await readdir(dir, { withFileTypes: true });
        for (const ent of ents) {
          const p = join(dir, ent.name);
          if (ent.isDirectory()) await walk(p);
          else files.push(p);
        }
      }
      await walk(base);
      return { outDir: base, files };
    } catch (e) {
      // Fall through to extraction if decompilation fails
    }
  }

  // Fallback: extract classes/resources
  await new Promise((resolve) => {
    const proc = spawn("jar", ["xf", jarPath], { cwd: base, windowsHide: true });
    proc.on("close", () => resolve(undefined));
    proc.on("error", () => resolve(undefined));
  });
  const files: string[] = [];
  async function walk(dir: string) {
    const ents = await readdir(dir, { withFileTypes: true });
    for (const ent of ents) {
      const p = join(dir, ent.name);
      if (ent.isDirectory()) await walk(p);
      else files.push(p);
    }
  }
  await walk(base);
  return { outDir: base, files };
}

export async function downloadJarFromUrl(url: string, filename?: string): Promise<{ savedPath: string }> {
  const outDir = join(process.cwd(), "downloads");
  await mkdir(outDir, { recursive: true });
  const urlBase = url.split("?")[0] || url;
  const name = filename || basename(urlBase) || `download-${randomUUID().slice(0, 8)}.jar`;
  const finalName = name.endsWith(".jar") ? name : name + ".jar";
  const dest = join(outDir, finalName);
  await downloadFile(url, dest);
  return { savedPath: dest };
}

export async function downloadJarFromModrinth(projectId: string, versionId?: string): Promise<{ savedPath: string }> {
  try {
    if (versionId) {
      const vUrl = `https://api.modrinth.com/v2/version/${versionId}`;
      const res = await new Promise<string>((resolve, reject) => {
        https.get(vUrl, { headers: { "User-Agent": userAgent() } }, (resp) => {
          let data = "";
          resp.on("data", (d) => (data += d));
          resp.on("end", () => resolve(data));
        }).on("error", reject);
      });
      const v = JSON.parse(res) as any;
      const file = v.files?.find((f: any) => f.primary) || v.files?.[0];
      if (file?.url) {
        const outDir = join(process.cwd(), "downloads");
        await mkdir(outDir, { recursive: true });
        const fname = file.filename || `${projectId || "mod"}.jar`;
        const dest = join(outDir, fname);
        await downloadFile(file.url, dest);
        return { savedPath: dest };
      }
    } else if (projectId) {
      const vUrl = `https://api.modrinth.com/v2/project/${projectId}/version?featured=true`;
      const res = await new Promise<string>((resolve, reject) => {
        https.get(vUrl, { headers: { "User-Agent": userAgent() } }, (resp) => {
          let data = "";
          resp.on("data", (d) => (data += d));
          resp.on("end", () => resolve(data));
        }).on("error", reject);
      });
      const versions = JSON.parse(res);
      const v = Array.isArray(versions) ? versions[0] : null;
      const file = (v as any)?.files?.find((f: any) => f.primary) || (v as any)?.files?.[0];
      if (file?.url) {
        const outDir = join(process.cwd(), "downloads");
        await mkdir(outDir, { recursive: true });
        const fname = file.filename || `${projectId}.jar`;
        const dest = join(outDir, fname);
        await downloadFile(file.url, dest);
        return { savedPath: dest };
      }
    }
  } catch (e) {
    throw e;
  }
  throw new Error("Не удалось получить ссылку на скачивание с Modrinth");
}

export async function scaffoldFromJar(ctx: {
  jarPath: string;
  projectDir?: string;
  targetLoader: "paper" | "purpur" | "folia" | "fabric" | "neoforge";
  projectName?: string;
}): Promise<{ projectDir: string; created: string[] }> {
  const analysis = await analyzeJar(ctx.jarPath);
  const name = ctx.projectName || basename(ctx.jarPath).replace(/\.jar$/i, "");
  const dir = ctx.projectDir || join(process.cwd(), name + "-addon");
  await mkdir(dir, { recursive: true });
  const created: string[] = [];

  await mkdir(join(dir, "src", "main", "java"), { recursive: true });
  await mkdir(join(dir, "src", "main", "resources"), { recursive: true });

  let pkg = analysis.packages[0] || "com.example.addon";
  if ((!analysis.packages[0] || analysis.packages[0].length === 0) && analysis.mainClass && analysis.mainClass.includes(".")) {
    const parts = analysis.mainClass.split(".");
    parts.pop();
    pkg = parts.join(".");
  }

  if (ctx.targetLoader === "fabric") {
    const modId = name.toLowerCase().replace(/[^a-z0-9_]/g, "_").replace(/^_+|_+$/g, "") || "addon";
    // Try to extract modid from fabric.mod.json if present
    const fmj = analysis.fabricModJson as any;
    const idFromJson = fmj?.id || fmj?.["id"];
    const finalModId = typeof idFromJson === "string" && idFromJson ? idFromJson : modId;
    const pkgDir = join(dir, "src", "main", "java", ...pkg.split("."));
    await mkdir(pkgDir, { recursive: true });
    const mainClassName = analysis.mainClass?.split(".").pop() || "AddonMod";
    const modClass = `package ${pkg};

import net.fabricmc.api.ModInitializer;

public class ${mainClassName} implements ModInitializer {
    public static final String MOD_ID = "${finalModId}";

    @Override
    public void onInitialize() {
        // TODO: Инициализация мода
    }
}
`;
    const modPath = join(pkgDir, mainClassName + ".java");
    await writeFile(modPath, modClass);
    created.push(modPath);

    const fabricJson = {
      schemaVersion: 1,
      id: finalModId,
      version: "1.0.0",
      name: name,
      description: `Аддон на основе ${basename(ctx.jarPath)}`,
      authors: ["mc-ide"],
      contact: {},
      license: ["MIT"],
      environment: "*",
      entrypoints: {
        main: [
          {
            adapter: "default",
            value: `${pkg}.${mainClassName}`,
          },
        ],
      },
      depends: {
        fabricloader: ">=0.15.0",
        minecraft: "~1.21",
        java: ">=21",
      },
    };
    const fjPath = join(dir, "src", "main", "resources", "fabric.mod.json");
    await writeFile(fjPath, JSON.stringify(fabricJson, null, 2));
    created.push(fjPath);

    const buildGradle = `plugins {
    id 'fabric-loom' version '1.7-SNAPSHOT'
    id 'maven-publish'
}

version = '1.0.0'
group = '${pkg}'

base {
    archivesName = '${finalModId}'
}

repositories {
    mavenCentral()
}

dependencies {
    minecraft 'com.mojang:minecraft:1.21.1'
    mappings 'net.fabricmc:yarn:1.21.1+build.3:v2'
    modImplementation 'net.fabricmc:fabric-loader:0.16.5'
    modImplementation 'net.fabricmc.fabric-api:fabric-api:0.105.0+1.21.1'
}

processResources {
    inputs.property "version", project.version
    filesMatching("fabric.mod.json") {
        expand "version": project.version
    }
}

tasks.withType(JavaCompile).configureEach {
    it.options.release = 21
}

java {
    withSourcesJar()
    sourceCompatibility = JavaVersion.VERSION_21
    targetCompatibility = JavaVersion.VERSION_21
}
`;
    const bgPath = join(dir, "build.gradle");
    await writeFile(bgPath, buildGradle);
    created.push(bgPath);
    const settings = `pluginManagement {
    repositories {
        maven { url = 'https://maven.fabricmc.net/' }
        mavenCentral()
        gradlePluginPortal()
    }
}
rootProject.name = '${finalModId}'
`;
    const stPath = join(dir, "settings.gradle");
    await writeFile(stPath, settings);
    created.push(stPath);
    const gwPath = join(dir, "gradle/wrapper/gradle-wrapper.properties");
    await mkdir(join(dir, "gradle", "wrapper"), { recursive: true });
    await writeFile(gwPath, "distributionBase=GRADLE_USER_HOME\ndistributionPath=wrapper/dists\ndistributionUrl=https\\://services.gradle.org/distributions/gradle-8.10.2-bin.zip\nzipStoreBase=GRADLE_USER_HOME\nzipStorePath=wrapper/dists\n");
    created.push(gwPath);
    return { projectDir: dir, created };
  }

  if (ctx.targetLoader === "neoforge") {
    const modId = name.toLowerCase().replace(/[^a-z0-9_]/g, "_").replace(/^_+|_+$/g, "") || "addon";
    const pkgDir = join(dir, "src", "main", "java", ...pkg.split("."));
    await mkdir(pkgDir, { recursive: true });
    const mainClassName = analysis.mainClass?.split(".").pop() || "AddonMod";
    const modClass = `package ${pkg};

import net.neoforged.fml.common.Mod;

@Mod("${modId}")
public class ${mainClassName} {
    public ${mainClassName}() {
        // TODO: Инициализация мода
    }
}
`;
    const modPath = join(pkgDir, mainClassName + ".java");
    await writeFile(modPath, modClass);
    created.push(modPath);

    const modsToml = `modLoader="javafml"
loaderVersion="[4,)"
license="MIT"

[[mods]]
modId="${modId}"
version="1.0.0"
displayName="${name}"
description='''Аддон на основе ${basename(ctx.jarPath)}'''
authors="mc-ide"

[[dependencies.${modId}]]
modId="neoforge"
type="required"
versionRange="[21.1,)"
ordering="NONE"
side="BOTH"

[[dependencies.${modId}]]
modId="minecraft"
type="required"
versionRange="[1.21.1,1.22)"
ordering="NONE"
side="BOTH"
`;
    const mtPath = join(dir, "src", "main", "resources", "META-INF", "neoforge.mods.toml");
    await mkdir(join(dir, "src", "main", "resources", "META-INF"), { recursive: true });
    await writeFile(mtPath, modsToml);
    created.push(mtPath);

    const buildGradle = `plugins {
    id 'java-library'
    id 'net.neoforged.moddev' version '1.0.21'
}

version = '1.0.0'
group = '${pkg}'

base {
    archivesName = '${modId}'
}

java.toolchain.languageVersion = JavaLanguageVersion.of(21)

neoForge {
    version = "21.1.72"
    runs {
        client { client() }
        server { server() }
    }
    mods {
        "${modId}" {
            sourceSet(sourceSets.main)
        }
    }
}

sourceSets.main.resources { srcDir 'src/generated/resources' }
`;
    const bgPath = join(dir, "build.gradle");
    await writeFile(bgPath, buildGradle);
    created.push(bgPath);
    const settings = `pluginManagement {
    repositories {
        maven { url = 'https://maven.neoforged.net/releases' }
        gradlePluginPortal()
    }
}
rootProject.name = '${modId}'
`;
    const stPath = join(dir, "settings.gradle");
    await writeFile(stPath, settings);
    await writeFile(join(dir, "gradle/wrapper/gradle-wrapper.properties"), "distributionBase=GRADLE_USER_HOME\ndistributionPath=wrapper/dists\ndistributionUrl=https\\://services.gradle.org/distributions/gradle-8.10.2-bin.zip\nzipStoreBase=GRADLE_USER_HOME\nzipStorePath=wrapper/dists\n");
    return { projectDir: dir, created };
  }

  // Default: paper/purpur/folia
  const pkgDir = join(dir, "src", "main", "java", ...pkg.split("."));
  await mkdir(pkgDir, { recursive: true });
  const mainClassName = analysis.mainClass?.split(".").pop() || basename(ctx.jarPath).replace(/[^A-Za-z0-9]/g, "") || "AddonPlugin";
  const pluginClass = `package ${pkg};

import org.bukkit.plugin.java.JavaPlugin;

public class ${mainClassName} extends JavaPlugin {
    @Override
    public void onEnable() {
        getLogger().info("${name} enabled");
    }

    @Override
    public void onDisable() {
        getLogger().info("${name} disabled");
    }
}
`;
  const pluginPath = join(pkgDir, mainClassName + ".java");
  await writeFile(pluginPath, pluginClass);
  created.push(pluginPath);
  const pluginYml = `name: ${name}
version: 1.0.0
main: ${analysis.mainClass || pkg + '.' + mainClassName}
api-version: '1.21'
`;
  const pyPath = join(dir, "src", "main", "resources", "plugin.yml");
  await writeFile(pyPath, pluginYml);
  created.push(pyPath);
  const repo = ctx.targetLoader === "folia" ? "https://repo.papermc.io/repository/maven-public/" : "https://repo.papermc.io/repository/maven-public/";
  const dep = ctx.targetLoader === "folia" ? "dev.folia:folia-api:1.21.1-R0.1-SNAPSHOT" : ctx.targetLoader === "purpur" ? "org.purpurmc.purpur:purpur-api:1.21.1-R0.1-SNAPSHOT" : "io.papermc.paper:paper-api:1.21.1-R0.1-SNAPSHOT";
  const buildGradle = `plugins {
    id 'java'
}

group = '${pkg}'
version = '1.0.0'

repositories {
    mavenCentral()
    maven { url = '${repo}' }
}

dependencies {
    compileOnly '${dep}'
}

java {
    toolchain {
        languageVersion = JavaLanguageVersion.of(21)
    }
}
`;
  const bgPath = join(dir, "build.gradle");
  await writeFile(bgPath, buildGradle);
  created.push(bgPath);
  const settings = `rootProject.name = '${name}'\n`;
  const stPath = join(dir, "settings.gradle");
  await writeFile(stPath, settings);
  created.push(stPath);
  return { projectDir: dir, created };
}
