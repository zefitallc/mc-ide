/**
 * Сквозная проверка генератора проектов.
 *
 * Запуск:
 *   node scripts-dist/scripts/generate-check.js <куда> [--build] [--case <метка>]
 *
 * Флаг --case ограничивает проверку одной меткой из CASES (например
 * `paper-1.21.11`). Нужен, чтобы гонять один случай в цикле: полный
 * прогон собирает одиннадцать проектов и занимает минуты, а ошибка в
 * одном заготовке проявляется за секунды.
 *
 * Создаёт проект каждого типа — моды Fabric и NeoForge на обеих ветках
 * Minecraft, датапаки (обе ветки pack.mcmeta) и плагины всех четырёх
 * ядер (Paper, Spigot, Purpur, Folia) — и сверяет получившиеся файлы
 * с ожиданиями.
 * С флагом --build дополнительно запускает `gradlew build` для
 * Gradle-проектов: без этого проверка не заметила бы, что шаблон
 * собирает мусор. Датапаки не собираются по определению.
 *
 * Ожидания заданы в таблице случаев, а не выведены из той же логики,
 * что и генератор: иначе проверка подтверждала бы саму себя. Версии
 * зафиксированы, а не берутся последние — проверка должна ломаться,
 * когда ломается поддержка версии, а не когда Mojang выпустила релиз.
 */
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import {
  RANGE_FORMAT_MIN,
  fetchLoaderOptions,
  suggestPackage,
  type CreateProjectResult,
  type ElementSpec,
  type LoaderId,
  type LoaderVersionOption,
  type NewProjectRequest,
} from "@mc-ide/core";
import {
  buildResourceTargets,
  createNeoForgeElement,
  createProject,
  exportBlockbenchProject,
  importBlockbenchModel,
  placeholderPng,
  renderSnippets,
  runGradle,
  neoforgeMinecraftRange,
  validateNewProject,
  type GradleTaskName,
} from "@mc-ide/generators";

/**
 * Все файлы в папке и во вложенных.
 *
 * Нужна рекурсивно: незакрытый плейсхолдер может лежать в любом ресурсе,
 * а проверка по одному пути пропускала бы остальные.
 */
async function filesUnder(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await filesUnder(path)));
    else found.push(path);
  }
  return found;
}

/** Есть ли файл: для проверки, что Gradle-файлов у датапака нет. */
async function exists(path: string): Promise<boolean> {
  try {
    await readFile(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Пишет карточку в .mcide/elements.json, как это делает IDE после
 * создания элемента. Без неё пересборка ModTabs при создании второго
 * элемента не увидела бы первый: источник истины о своих вкладках —
 * этот журнал, а не сами классы.
 */
async function saveElementLibrary(
  projectDir: string,
  record: { name: string; kind: "block" | "item"; spec: object },
): Promise<void> {
  type LibraryEntry = typeof record & { createdAt: string; updatedAt: string };
  const path = join(projectDir, ".mcide", "elements.json");
  let records: LibraryEntry[] = [];
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as { elements?: unknown };
    if (Array.isArray(parsed.elements)) records = parsed.elements as LibraryEntry[];
  } catch {
    // Файла ещё нет — первый элемент проекта.
  }
  const now = new Date().toISOString();
  const next: LibraryEntry[] = records
    .filter((entry) => entry.name !== record.name)
    .concat([{ ...record, createdAt: now, updatedAt: now }])
    .sort((a, b) => a.name.localeCompare(b.name));
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify({ elements: next }, null, 2)}\n`, "utf8");
}

const [targetRoot, ...flags] = process.argv.slice(2);
if (!targetRoot) {
  console.error("Нужны аргументы: <куда> [--build] [--case <метка>]");
  process.exit(2);
}
const shouldBuild = flags.includes("--build");

/**
 * Как Gradle-проект задаёт версию Java и где хранит id.
 *
 * Различия не декоративные: у Fabric и плагинов версия Java идёт через
 * source/targetCompatibility, а toolchain не задаётся, и id живёт не
 * в gradle.properties (там лишь имя архива) — в fabric.mod.json и
 * plugin.yml соответственно. Проверка, жёстко ждущая mod_id,
 * спотыкалась бы на них, а ждущая JavaLanguageVersion — на Fabric.
 */
const BY_LOADER: Record<
  Exclude<LoaderId, "datapack" | "sandbox">,
  { javaLine: (java: number) => string; modIdLine: string }
> = {
  fabric: {
    javaLine: (java) => `sourceCompatibility = JavaVersion.VERSION_${java}`,
    modIdLine: "archives_base_name=testmod",
  },
  neoforge: {
    javaLine: (java) => `java.toolchain.languageVersion = JavaLanguageVersion.of(${java})`,
    modIdLine: "mod_id=testmod",
  },
  // Все четыре ядра плагина собираются одинаково: простая java-сборка,
  // id уходит в plugin.yml, в properties остаётся имя архива.
  paper: {
    javaLine: (java) => `sourceCompatibility = JavaVersion.VERSION_${java}`,
    modIdLine: "archives_base_name=testmod",
  },
  spigot: {
    javaLine: (java) => `sourceCompatibility = JavaVersion.VERSION_${java}`,
    modIdLine: "archives_base_name=testmod",
  },
  purpur: {
    javaLine: (java) => `sourceCompatibility = JavaVersion.VERSION_${java}`,
    modIdLine: "archives_base_name=testmod",
  },
  folia: {
    javaLine: (java) => `sourceCompatibility = JavaVersion.VERSION_${java}`,
    modIdLine: "archives_base_name=testmod",
  },
};

/** Случай Gradle-проекта: мод Fabric/NeoForge или плагин на любом ядре. */
type GradleCase = {
  loader: Exclude<LoaderId, "datapack" | "sandbox">;
  gameVersion: string;
  /** Ожидаемая major-версия Java в toolchain и в Gradle. */
  javaVersion: number;
  label: string;
  /** Только Fabric: true — игра необфусцирована (26.x), Loom без remap. */
  unobfuscated?: boolean;
  /** Только плагины: артефакт api, например io.papermc.paper:paper-api. */
  apiArtifact?: string;
  /**
   * Только плагины: закреплённая версия api. Строка — версия в maven
   * неизменяема; RegExp — для Purpur, чьи номера сборок растут
   * ежедневно и фиксировать их нельзя: проверка сломалась бы не из-за
   * генератора, а из-за нового билда upstream.
   */
  pluginApiVersion?: string | RegExp;
  /** Только плагины: ожидаемый URL репозитория в build.gradle. */
  repositoryUrl?: string;
  /** Только плагины: ожидаемое api-version в plugin.yml. */
  apiVersion?: string;
  /** Только плагины: true — в plugin.yml обязан быть folia-supported. */
  foliaSupported?: boolean;
};

/** Случай датапака: формат пакета вместо Java и Gradle. */
type DatapackCase = {
  loader: "datapack";
  gameVersion: string;
  /** Ожидаемый формат пакета, например "94.1" или "81". */
  packFormat: string;
  label: string;
};

type TestCase = GradleCase | DatapackCase;

const CASES: TestCase[] = [
  { loader: "fabric", gameVersion: "1.21.11", javaVersion: 21, unobfuscated: false, label: "fabric-1.21.11" },
  { loader: "neoforge", gameVersion: "1.21.11", javaVersion: 21, unobfuscated: false, label: "neoforge-1.21.11" },
  { loader: "neoforge", gameVersion: "26.1", javaVersion: 25, unobfuscated: true, label: "neoforge-26.1" },
  { loader: "fabric", gameVersion: "26.1", javaVersion: 25, unobfuscated: true, label: "fabric-26.1" },
  // 81 < 82: старый pack_format. 94.1 ≥ 82: min/max_format с минором.
  // 121 — годовая версия без минора, но уже с min/max_format.
  { loader: "datapack", gameVersion: "1.21.8", packFormat: "81", label: "datapack-1.21.8" },
  { loader: "datapack", gameVersion: "1.21.11", packFormat: "94.1", label: "datapack-1.21.11" },
  { loader: "datapack", gameVersion: "26.3", packFormat: "121", label: "datapack-26.3" },
  {
    loader: "paper",
    gameVersion: "1.21.11",
    javaVersion: 21,
    apiArtifact: "io.papermc.paper:paper-api",
    pluginApiVersion: "1.21.11-R0.1-SNAPSHOT",
    repositoryUrl: "https://repo.papermc.io/repository/maven-public/",
    apiVersion: "1.21",
    label: "paper-1.21.11",
  },
  // Spigot держит R0.x-SNAPSHOT; у 1.21.11 есть и R0.1, и R0.2 —
  // генератор обязан выбрать R0.2 (более свежая ревизия).
  {
    loader: "spigot",
    gameVersion: "1.21.11",
    javaVersion: 21,
    apiArtifact: "org.spigotmc:spigot-api",
    pluginApiVersion: "1.21.11-R0.2-SNAPSHOT",
    repositoryUrl: "https://hub.spigotmc.org/nexus/content/repositories/snapshots/",
    apiVersion: "1.21",
    label: "spigot-1.21.11",
  },
  // Purpur: версии вида 26.1.2.build.N-stable, номера сборок растут —
  // закреплён паттерн, а не конкретное число.
  {
    loader: "purpur",
    gameVersion: "26.1.2",
    javaVersion: 25,
    apiArtifact: "org.purpurmc.purpur:purpur-api",
    pluginApiVersion: /^26\.1\.2\.build\.\d+-stable$/,
    repositoryUrl: "https://repo.purpurmc.org/snapshots/",
    apiVersion: "26.1",
    label: "purpur-26.1.2",
  },
  // Folia: тот же репозиторий, что у Paper, но свой артефакт и
  // обязательный флаг folia-supported в plugin.yml.
  {
    loader: "folia",
    gameVersion: "1.21.11",
    javaVersion: 21,
    apiArtifact: "dev.folia:folia-api",
    pluginApiVersion: "1.21.11-R0.1-SNAPSHOT",
    repositoryUrl: "https://repo.papermc.io/repository/maven-public/",
    apiVersion: "1.21",
    foliaSupported: true,
    label: "folia-1.21.11",
  },
];

const log = (message: string) => console.log(message);
const problems: string[] = [];

function check(condition: boolean, message: string): void {
  if (condition) {
    log(`  ок   ${message}`);
  } else {
    log(`  СБОЙ ${message}`);
    problems.push(message);
  }
}

async function pickOption(
  loader: LoaderId,
  gameVersion: string,
): Promise<LoaderVersionOption> {
  const options = await fetchLoaderOptions(loader);
  const found = options.find(
    (option) =>
      "gameVersion" in option.toolchain &&
      option.toolchain.gameVersion === gameVersion,
  );
  if (!found) {
    throw new Error(
      `Для ${loader} ${gameVersion} нет опции. Есть: ${options
        .slice(0, 8)
        .map((option) =>
          "gameVersion" in option.toolchain ? option.toolchain.gameVersion : "sandbox",
        )
        .join(", ")}`,
    );
  }
  return found;
}

/**
 * Проверки датапака: формат в pack.mcmeta, структура data/ и то, что
 * Gradle-файлов в проекте нет.
 *
 * Граница 82 важна: до неё игра ждёт pack_format, начиная с неё —
 * обязательные min_format/max_format, а pack_format в этом случае
 * включать запрещено. Расхождение здесь = пакет, который игра
 * помечает несовместимым, при том что всё остальное верно.
 */
async function checkDatapack(
  result: CreateProjectResult,
  testCase: DatapackCase,
  request: NewProjectRequest,
): Promise<void> {
  const read = (relative: string) =>
    readFile(join(result.path, ...relative.split("/")), "utf8");

  // Проверяется то, что легло в манифест проекта, а не то, что пришло
  // в запрос: сравнение запроса с самим собой подтвердило бы только
  // согласованность таблицы с каталогом, но не факт записи.
  const toolchain = result.manifest.toolchain;
  const actualFormat =
    toolchain.loader === "datapack"
      ? `${toolchain.packFormat}${toolchain.packFormatMinor > 0 ? `.${toolchain.packFormatMinor}` : ""}`
      : "(не датапак)";
  check(actualFormat === testCase.packFormat, `toolchain: формат ${testCase.packFormat}`);
  check(
    result.manifest.generatedBy === `datapack@pack-${testCase.packFormat}`,
    `generatedBy: datapack@pack-${testCase.packFormat} (фактически ${result.manifest.generatedBy})`,
  );

  const mcmeta = JSON.parse(await read("pack.mcmeta")) as {
    pack: {
      description?: unknown;
      pack_format?: number;
      min_format?: unknown;
      max_format?: unknown;
    };
  };
  check(typeof mcmeta.pack.description === "string", "pack.mcmeta: описание строкой");

  const [majorRaw = "0", minorRaw] = testCase.packFormat.split(".");
  const major = Number(majorRaw);
  const minor = Number(minorRaw ?? "0");
  if (major >= RANGE_FORMAT_MIN) {
    const expected = minor > 0 ? [major, minor] : major;
    check(
      JSON.stringify(mcmeta.pack.min_format) === JSON.stringify(expected),
      `pack.mcmeta: min_format = ${JSON.stringify(expected)}, фактически ${JSON.stringify(mcmeta.pack.min_format)}`,
    );
    check(
      JSON.stringify(mcmeta.pack.max_format) === JSON.stringify(expected),
      `pack.mcmeta: max_format = ${JSON.stringify(expected)}`,
    );
    check(
      mcmeta.pack.pack_format === undefined,
      "pack.mcmeta: pack_format отсутствует (для формата ≥82 он запрещён)",
    );
  } else {
    check(
      mcmeta.pack.pack_format === major,
      `pack.mcmeta: pack_format = ${major}, фактически ${String(mcmeta.pack.pack_format)}`,
    );
    check(
      mcmeta.pack.min_format === undefined && mcmeta.pack.max_format === undefined,
      "pack.mcmeta: min/max_format отсутствуют (игры до 1.21.9 их не знают)",
    );
  }

  const loadFunction = await read(`data/${request.modId}/function/load.mcfunction`);
  check(loadFunction.includes("say"), "load.mcfunction: есть say");

  const tag = JSON.parse(await read("data/minecraft/tags/function/load.json")) as {
    values?: string[];
  };
  check(
    Array.isArray(tag.values) && tag.values.includes(`${request.modId}:load`),
    `тег load.json: ссылка на ${request.modId}:load`,
  );

  const readme = await read("README.md");
  check(readme.includes(testCase.packFormat), `README: упомянут формат ${testCase.packFormat}`);

  // Датапак не собирается — наивные проверки здесь отсутствие, а не присутствие.
  for (const gradleFile of ["build.gradle", "gradle.properties", "gradlew"]) {
    check(
      !(await exists(join(result.path, gradleFile))),
      `${gradleFile} отсутствует (у датапака сборки нет)`,
    );
  }
}

/**
 * Самопроверка совместимости с Blockbench на временных файлах.
 *
 * Gradle не нужен: проверяются разбор экспорта «Java Block/Item»,
 * поиск PNG рядом с JSON, переписывание ссылок на текстуры мода,
 * обратный экспорт в .bbmodel и главное обещание — что сохранение
 * элемента с modelSource: "blockbench" не включает модель и текстуры
 * в цели пересоздания.
 */
async function checkBlockbench(): Promise<void> {
  log("\n=== Blockbench: импорт и экспорт модели ===");
  const root = await mkdtemp(join(tmpdir(), "mcide-bb-"));
  try {
    const modId = "testmod";
    const projectDir = join(root, "proj");
    const exportDir = join(root, "export");

    // Экспорт Blockbench: JSON с картой textures и PNG рядом. Папка
    // textures/ внутри — типичная структура, при которой поиск текстуры
    // по базовому имени обязан зайти во вложенность.
    await mkdir(join(exportDir, "textures"), { recursive: true });
    await writeFile(join(exportDir, "textures", "side.png"), placeholderPng("side"));
    const sourcePath = join(exportDir, "model.json");
    await writeFile(
      sourcePath,
      JSON.stringify({
        parent: "minecraft:block/block",
        textures: { all: "block/side", top: "block/side" },
        elements: [
          {
            from: [0, 0, 0],
            to: [16, 16, 16],
            rotation: { origin: [8, 8, 8], axis: "y", angle: 45 },
            faces: Object.fromEntries(
              ["down", "up", "north", "south", "west", "east"].map((dir) => [
                dir,
                { uv: [0, 0, 16, 16], texture: "#all" },
              ]),
            ),
          },
        ],
      }),
      "utf8",
    );

    const imported = await importBlockbenchModel({
      projectDir,
      modId,
      kind: "block",
      name: "coal_brick",
      modelJsonPath: sourcePath,
    });

    const assetsDir = join(projectDir, "src", "main", "resources", "assets", modId);
    const model = JSON.parse(
      await readFile(join(assetsDir, "models", "block", "coal_brick.json"), "utf8"),
    ) as {
      textures?: Record<string, string>;
      elements?: { rotation?: { angle?: number } }[];
    };
    check(
      imported.missingTextures.length === 0,
      `импорт без потерь текстур (${imported.missingTextures.join(", ") || "все найдены"})`,
    );
    check(
      model.textures?.all === `${modId}:block/coal_brick_all` &&
        model.textures?.top === `${modId}:block/coal_brick_top`,
      "ссылки текстур переписаны на ресурсы мода",
    );
    check(
      (await exists(join(assetsDir, "textures", "block", "coal_brick_all.png"))) &&
        (await exists(join(assetsDir, "textures", "block", "coal_brick_top.png"))),
      "PNG текстур перенесены в assets/<modid>/textures/block",
    );
    check((model.elements?.length ?? 0) === 1, "импортирован один блок модели");
    check(model.elements?.[0]?.rotation?.angle === 45, "поворот блока сохранён");

    // Сохранение элемента с пометкой Blockbench не должно затирать
    // импортированную модель, но обязано пересоздавать блокстейт.
    const targets = buildResourceTargets({
      projectDir,
      modId,
      gameVersion: "1.21.11",
      kind: "block",
      name: "coal_brick",
      spec: { modelSource: "blockbench" },
    }).map((target) => target.path.replaceAll("\\", "/"));
    check(
      !targets.some((path) => path.endsWith("models/block/coal_brick.json")),
      "regen: импортированная модель не входит в цели пересоздания",
    );
    check(
      !targets.some((path) => path.endsWith("textures/block/coal_brick.png")),
      "regen: процедурная текстура не входит в цели пересоздания",
    );
    check(
      targets.some((path) => path.endsWith("blockstates/coal_brick.json")),
      "regen: блокстейт пересоздаётся всегда",
    );
    const generatedTargets = buildResourceTargets({
      projectDir,
      modId,
      gameVersion: "1.21.11",
      kind: "block",
      name: "coal_brick",
      spec: {},
    }).map((target) => target.path.replaceAll("\\", "/"));
    check(
      generatedTargets.some((path) => path.endsWith("models/block/coal_brick.json")),
      "regen: у обычного элемента модель остаётся процедурной",
    );

    // Обратный экспорт: из импортированной модели собирается .bbmodel.
    const bbPath = await exportBlockbenchProject({
      projectDir,
      modId,
      kind: "block",
      name: "coal_brick",
    });
    const bb = JSON.parse(await readFile(bbPath, "utf8")) as {
      meta?: { model_format?: string };
      textures?: { source?: string }[];
      elements?: { faces?: Record<string, { texture?: number }>; rotation?: number[] }[];
      outliner?: unknown[];
    };
    check(bb.meta?.model_format === "java_block", "bbmodel: формат java_block");
    check((bb.textures?.length ?? 0) === 2, "bbmodel: по слоту на каждую текстуру");
    check(
      (bb.textures ?? []).every((texture) =>
        texture.source?.startsWith("data:image/png;base64,"),
      ),
      "bbmodel: текстуры встроены как data: URL",
    );
    check((bb.elements?.length ?? 0) === 1, "bbmodel: один куб из импортированной модели");
    check(bb.elements?.[0]?.rotation?.[1] === -45, "bbmodel: угол Y развёрнут (знак Blockbench)");
    check(bb.elements?.[0]?.faces?.north?.texture === 0, "bbmodel: грани ссылаются на слот 0");
    check((bb.outliner?.length ?? 0) === 1, "bbmodel: outliner содержит куб");

    // Сгенерированная куб-модель (без elements) — стартовая точка.
    await mkdir(join(assetsDir, "models", "item"), { recursive: true });
    await mkdir(join(assetsDir, "textures", "item"), { recursive: true });
    await writeFile(join(assetsDir, "textures", "item", "charm.png"), placeholderPng("charm"));
    await writeFile(
      join(assetsDir, "models", "item", "charm.json"),
      `${JSON.stringify(
        { parent: "minecraft:item/generated", textures: { layer0: `${modId}:item/charm` } },
        null,
        2,
      )}\n`,
      "utf8",
    );
    const genBbPath = await exportBlockbenchProject({
      projectDir,
      modId,
      kind: "item",
      name: "charm",
    });
    const genBb = JSON.parse(await readFile(genBbPath, "utf8")) as {
      elements?: { from?: number[]; to?: number[] }[];
    };
    check(genBb.elements?.length === 1, "bbmodel: из куб-модели предмета построен полный куб");
    check(
      JSON.stringify(genBb.elements?.[0]?.from) === "[0,0,0]" &&
        JSON.stringify(genBb.elements?.[0]?.to) === "[16,16,16]",
      "bbmodel: куб занимает 0..16 по всем осям",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/**
 * Самопроверка подсказок имени проекта.
 *
 * Ошибка здесь не видна ни компилятору, ни сборке: «craft_update»
 * превращался в пакет craft.update, и проект создавался с двумя
 * папками вместо одной. Проверяются ровно те случаи, из-за которых
 * правило и появилось.
 */
async function checkNaming(): Promise<void> {
  log("\n=== Подсказки имени проекта ===");
  check(
    suggestPackage("craft_update") === "craft_update",
    "craft_update остаётся одним сегментом пакета",
  );
  check(
    suggestPackage("Угольные печи") === "ugolnye.pechi",
    "кириллица транслитерируется, слова делятся по пробелу",
  );
  check(suggestPackage("2fa helper") === "p2fa.helper", "сегмент с цифры получает префикс p");
  check(suggestPackage("new") === "pnew", "служебное слово Java получает префикс p");
  check(suggestPackage("   ") === "com.example.mod", "пустое имя даёт запасной пакет");
}

// Ограничение одной меткой: см. описание в шапке файла. Объявлено
// здесь, а не рядом с разбором аргументов: CASES объявлен ниже по
// модулю, и обращение к нему выше шло бы до инициализации.
const caseFlag = flags.indexOf("--case");
const onlyCase = caseFlag >= 0 ? flags[caseFlag + 1] : undefined;
const cases = onlyCase ? CASES.filter((item) => item.label === onlyCase) : CASES;
if (cases.length === 0) {
  console.error(
    `Нет случая «${onlyCase}». Доступны: ${CASES.map((item) => item.label).join(", ")}`,
  );
  process.exit(2);
}

await mkdir(targetRoot, { recursive: true });

for (const testCase of cases) {
  log(`\n=== ${testCase.label} ===`);
  const projectRoot = join(targetRoot, testCase.label);
  await rm(projectRoot, { recursive: true, force: true });
  await mkdir(projectRoot, { recursive: true });

  const option = await pickOption(testCase.loader, testCase.gameVersion);
  const request: NewProjectRequest = {
    parentDir: projectRoot,
    dirName: "testmod",
    name: "Test Mod",
    modId: "testmod",
    basePackage: "com.example.testmod",
    toolchain: option.toolchain,
  };

  // Валидация мастера обязана быть согласована с той, что сработает
  // при создании: расхождение означало бы, что кнопка «Создать»
  // доступна с заведомо негодными данными.
  const before = validateNewProject(request);
  check(before.length === 0, `validateNewProject не нашёл проблем: ${before.join("; ")}`);

  const result = await createProject(request);
  log(`  создан: ${result.path}`);

  if (testCase.loader === "datapack") {
    await checkDatapack(result, testCase, request);
    continue;
  }

  // После datapack-ветки остался только Gradle, но объединение тулчейнов
  // об этом не знает: сужение через `in` — единственный честный способ
  // достать javaVersion, а не приведение типа, скрывающее опечатку.
  const toolchain = result.manifest.toolchain;
  if (!("javaVersion" in toolchain)) {
    throw new Error(`${testCase.label}: в манифесте нет javaVersion — это не Gradle-проект`);
  }
  check(toolchain.javaVersion === testCase.javaVersion, `манифест требует Java ${testCase.javaVersion}`);

  const gradle = await readFile(join(result.path, "build.gradle"), "utf8");
  const properties = await readFile(join(result.path, "gradle.properties"), "utf8");

  const style = BY_LOADER[testCase.loader];
  const javaLine = style.javaLine(testCase.javaVersion);
  check(gradle.includes(javaLine), `build.gradle: ${javaLine}`);
  check(
    properties.includes(style.modIdLine.replace("testmod", request.modId)),
    `gradle.properties: ${style.modIdLine}`,
  );

  if (testCase.loader === "fabric") {
    // На 26.1 Loom ставится без -remap и берёт обычную implementation:
    // обфускации нет, перемапливать нечего, а remapJar без маппингов
    // падает с «Configuration 'mappings' has no dependencies».
    const loomPlugin = testCase.unobfuscated
      ? 'net.fabricmc.fabric-loom"'
      : 'net.fabricmc.fabric-loom-remap"';
    check(gradle.includes(loomPlugin), `плагин Loom: ${loomPlugin}`);
    const dependency = testCase.unobfuscated ? "implementation " : "modImplementation ";
    check(gradle.includes(dependency), `зависимость Minecraft: ${dependency.trim()}`);

    // Формы требований в fabric.mod.json берутся из официального MDK, и
    // подменить их maven-диапазоном нельзя: загрузчик такой диапазон
    // не принимает, игра падает при запуске, а сборка при этом успешна —
    // то есть ломается ровно то, что `gradlew build` не проверяет.
    const modJson = JSON.parse(
      await readFile(join(result.path, "src", "main", "resources", "fabric.mod.json"), "utf8"),
    ) as {
      depends: Record<string, string>;
      entrypoints?: { main?: string[]; client?: string[] };
    };
    const expects = {
      minecraft: `~${testCase.gameVersion}`,
      java: `>=${testCase.javaVersion}`,
    };
    for (const [key, value] of Object.entries(expects)) {
      check(
        modJson.depends[key] === value,
        `fabric.mod.json: ${key} = ${JSON.stringify(modJson.depends[key])}, ждали ${JSON.stringify(value)}`,
      );
    }
    // Точка входа — FQCN с точками. Файловый путь с косыми чертами здесь
    // не виден ни сборке, ни `gradlew build`: игра падает при старте с
    // ClassNotFoundException на классе вида «com/example/testmod.TestMod».
    check(
      modJson.entrypoints?.main?.[0] === "com.example.testmod.TestMod",
      `fabric.mod.json: entrypoint main = ${String(modJson.entrypoints?.main?.[0])}`,
    );
    check(
      modJson.entrypoints?.client?.[0] === "com.example.testmod.client.TestModClient",
      `fabric.mod.json: entrypoint client = ${String(modJson.entrypoints?.client?.[0])}`,
    );
  } else if (testCase.loader === "neoforge") {
    check(gradle.includes("net.neoforged.moddev"), "плагин ModDevGradle на месте");

    // neoforge.mods.toml обязан содержать готовые значения. Официальный
    // MDK держит там `${mod_id}` и раскрывает их задачей
    // generateModMetadata; у нас такой задачи нет, и без неё загрузчик
    // читает `modId = '${mod_id}'` буквально, мод не опознаётся и игра
    // падает с «build/classes/java/main is not a valid mod file» —
    // при том, что `gradlew build` проходит.
    const toml = await readFile(
      join(result.path, "src", "main", "resources", "META-INF", "neoforge.mods.toml"),
      "utf8",
    );
    check(
      toml.includes(`modId = '${request.modId}'`),
      `neoforge.mods.toml: modId = '${request.modId}'`,
    );
    check(
      toml.includes(`versionRange = '${neoforgeMinecraftRange(testCase.gameVersion)}'`),
      `neoforge.mods.toml: диапазон Minecraft ${neoforgeMinecraftRange(testCase.gameVersion)}`,
    );
  } else {
    // Плагин: api обязателен compileOnly, а plugin.yml — с готовыми
    // значениями: подстановки в ресурсе не раскрывает ничто.
    const expectedApi = testCase.pluginApiVersion!;
    // Версию вырезаем из строки координаты, а не ищем по всему файлу:
    // RegExp-ожидание с якорями (^...$) должно сравниваться именно
    // со строкой версии, а не с началом build.gradle (`plugins {`).
    const marker = `${testCase.apiArtifact}:`;
    const markerAt = gradle.indexOf(marker);
    const actualApi = markerAt >= 0 ? gradle.slice(markerAt + marker.length, gradle.indexOf('"', markerAt)) : undefined;
    const apiOk =
      actualApi !== undefined &&
      (typeof expectedApi === "string"
        ? actualApi === expectedApi
        : expectedApi.test(actualApi));
    check(
      apiOk,
      `build.gradle: ${String(testCase.apiArtifact)} ${String(expectedApi)} (фактически ${actualApi ?? "нет"})`,
    );
    check(
      gradle.includes(`url = "${testCase.repositoryUrl}"`),
      `build.gradle: репозиторий ${String(testCase.repositoryUrl)}`,
    );
    const pluginYml = await readFile(
      join(result.path, "src", "main", "resources", "plugin.yml"),
      "utf8",
    );
    check(pluginYml.includes('name: "testmod"'), 'plugin.yml: name "testmod"');
    check(
      pluginYml.includes("main: com.example.testmod.TestMod"),
      "plugin.yml: main — FQCN точки входа",
    );
    check(
      pluginYml.includes(`api-version: "${testCase.apiVersion}"`),
      `plugin.yml: api-version "${String(testCase.apiVersion)}"`,
    );
    check(
      pluginYml.includes('version: "1.0.0"'),
      "plugin.yml: версия без плейсхолдеров",
    );
    // folia-supported — ровно для Folia: остальные ядра ключ не знают.
    if (testCase.foliaSupported) {
      check(
        pluginYml.includes("folia-supported: true"),
        "plugin.yml: folia-supported: true",
      );
    } else {
      check(
        !pluginYml.includes("folia-supported"),
        "plugin.yml: folia-supported отсутствует (ядро не Folia)",
      );
    }
    // Обёртка качается с тега gradle/gradle — важно, что она положена.
    check(await exists(join(result.path, "gradlew")), "gradlew на месте");
    check(
      await exists(join(result.path, "gradle", "wrapper", "gradle-wrapper.jar")),
      "gradle-wrapper.jar на месте",
    );
  }

  // Ни один ресурс не должен содержать нераскрытых `${...}`: значения
  // подставляет генератор, и оставшийся плейсхолдер попадёт в мод как
  // есть. Ни сборка, ни typecheck этого не видят.
  const resourcesDir = join(result.path, "src", "main", "resources");
  for (const path of await filesUnder(resourcesDir)) {
    const content = await readFile(path, "utf8");
    const placeholder = /\$\{[\w.]+\}/.exec(content);
    const where = path.slice(result.path.length + 1);
    check(
      placeholder === null,
      placeholder === null
        ? `в ${where} подстановок нет`
        : `в ${where} не раскрыто \`${placeholder[0]}\``,
    );
  }

  // Лишняя строка mappings ломает только 26.x — там её быть не должно.
  check(!/^\s*mappings\s*=/m.test(properties), "в gradle.properties нет строки mappings");

  // Заготовки кода: модуль заготовок не пишет на диск, а отдаёт текст
  // для панели. Проверяется и текст, и то, что он компилируется: файлы
  // кладутся в проект, а `gradlew build` ниже собирает их вместе с
  // остальными классами. Без этого заготовка с опечаткой в API
  // выглядела бы готовой, а ломала сборку только у пользователя.
  //
  // Ветка одна и для модов, и для плагинов: каталог src/main/java и
  // пакет snippets у них одинаковые, а код заготовок разный. Датапак
  // до сюда не доходит — у него нет Gradle и Java.
  {
    const snippets = renderSnippets({
      loader: testCase.loader,
      basePackage: request.basePackage,
      modId: request.modId,
      gameVersion: testCase.gameVersion,
    });
    check(snippets.length > 0, `snippets: для ${testCase.loader} есть заготовки`);

    const snippetsDir = join(
      result.path,
      "src",
      "main",
      "java",
      ...request.basePackage.split("."),
      "snippets",
    );
    await mkdir(snippetsDir, { recursive: true });
    // Клиентские заготовки кладутся в src/client/java: обращения к
    // net.minecraft.client не компилируются в classpath main, где
    // только серверная часть игры. Разделение проверяется тут же, а
    // не в рантайме у пользователя.
    const clientSnippetsDir = join(
      result.path,
      "src",
      "client",
      "java",
      ...request.basePackage.split("."),
      "snippets",
    );
    const clientCount = snippets.filter((snippet) => snippet.sourceSet === "client").length;
    if (clientCount > 0) {
      check(
        testCase.loader === "fabric" || testCase.loader === "neoforge",
        `snippets: клиентские заготовки только в модах (${testCase.loader})`,
      );
      await mkdir(clientSnippetsDir, { recursive: true });
    }

    for (const snippet of snippets) {
      // Не раскрытая подстановка попала бы в исходник как есть — это
      // видно только здесь: javac на `{{id}}` укажет «неизвестный символ»
      // без указания на заготовку.
      check(
        !snippet.code.includes("{{"),
        `snippets: в «${snippet.title}» подстановки раскрыты`,
      );
      check(
        snippet.code.startsWith(`package ${request.basePackage}.snippets;`),
        `snippets: «${snippet.title}» лежит в пакете заготовок`,
      );
      check(
        snippet.code.includes(`class ${snippet.className}`),
        `snippets: «${snippet.title}» объявляет класс ${snippet.className}`,
      );
      // Клиентский код обязан упоминать net.minecraft.client, а
      // серверный — не должен: иначе sourceSet проставлен неверно и
      // файл уйдёт не в тот каталог.
      if (snippet.sourceSet === "client") {
        check(
          snippet.code.includes("net.minecraft.client"),
          `snippets: «${snippet.title}» действительно клиентская`,
        );
      }
      await writeFile(
        join(snippet.sourceSet === "client" ? clientSnippetsDir : snippetsDir, `${snippet.className}.java`),
        snippet.code,
        "utf8",
      );
    }

    // Заготовки плагина не должны тащить классы Minecraft: у них
    // другой api и другой classpath, и такой файл не собрался бы.
    // Обратная проверка бессмысленна — Bukkit в classpath мода нет,
    // и это уже показал бы gradlew build.
    if (testCase.loader !== "fabric" && testCase.loader !== "neoforge") {
      const withMinecraft = snippets.filter((snippet) => snippet.code.includes("net.minecraft"));
      check(
        withMinecraft.length === 0,
        `snippets: у ${testCase.loader} заготовки только на Bukkit` +
          (withMinecraft.length > 0
            ? ` (лишнее: ${withMinecraft.map((s) => s.title).join(", ")})`
            : ""),
      );
    }
  }

  // Элементы NeoForge: блок со своей вкладкой и предмет в ванильной
  // вкладке покрывают оба механизма регистрации — RegisterEvent и
  // BuildCreativeModeTabContentsEvent. Компиляцию сгенерированного Java
  // подтверждает gradlew build ниже; без него здесь проверяется только
  // набор файлов, как и для остальных файлов проекта.
  if (testCase.loader === "neoforge") {
    const blockSpec: ElementSpec = {
      hardness: 3,
      resistance: 3,
      tool: "pickaxe",
      creativeTabName: "Строительные",
    };
    const block = await createNeoForgeElement({
      projectDir: result.path,
      modId: request.modId,
      basePackage: request.basePackage,
      gameVersion: testCase.gameVersion,
      kind: "block",
      name: "coal_brick",
      spec: blockSpec,
    });
    check(
      block.created.some((file) => file === "src/main/java/com/example/testmod/elements/CoalBrickElement.java"),
      "element: создан класс блока CoalBrickElement",
    );
    check(
      block.created.some((file) => file.endsWith("elements/ModTabs.java")),
      "element: создан общий класс вкладок ModTabs (NeoForge-версия)",
    );
    await saveElementLibrary(result.path, {
      name: "coal_brick",
      kind: "block",
      spec: blockSpec,
    });

    const item = await createNeoForgeElement({
      projectDir: result.path,
      modId: request.modId,
      basePackage: request.basePackage,
      gameVersion: testCase.gameVersion,
      kind: "item",
      name: "obsidian_shard",
      spec: { vanillaTab: "combat", maxStackSize: 16 },
    });
    const itemJava = join(result.path, "src", "main", "java", "com", "example", "testmod", "elements", "ObsidianShardElement.java");
    const itemSource = await readFile(itemJava, "utf8");
    check(item.created.includes("src/main/java/com/example/testmod/elements/ObsidianShardElement.java"), "element: создан класс предмета ObsidianShardElement");
    check(
      itemSource.includes("BuildCreativeModeTabContentsEvent") && itemSource.includes("CreativeModeTabs.COMBAT"),
      "element: предмет попадает в ванильную вкладку Combat",
    );

    const lang = JSON.parse(await readFile(join(result.path, "src", "main", "resources", "assets", "testmod", "lang", "en_us.json"), "utf8")) as Record<string, string>;
    check(
      lang["block.testmod.coal_brick"] === "CoalBrick" && lang["item.testmod.obsidian_shard"] === "ObsidianShard",
      "element: записи в en_us.json на месте",
    );

    const modTabs = await readFile(
      join(result.path, "src", "main", "java", "com", "example", "testmod", "elements", "ModTabs.java"),
      "utf8",
    );
    check(
      modTabs.includes("@EventBusSubscriber") && modTabs.includes("Registries.CREATIVE_MODE_TAB"),
      "element: ModTabs подписан на RegisterEvent своей вкладки",
    );
  }

  if (!shouldBuild) {
    log("  (сборка пропущена)");
    continue;
  }

  log("  запускаю gradlew build...");
  let tail = "";
  const run = await runGradle({
    projectDir: result.path,
    task: "build" as GradleTaskName,
    // JVM берётся из манифеста того же проекта: так проверяется
    // ровно то значение, которым IDE будет запускать сборку.
    runtimeJava: toolchain.gradleRuntimeJava,
    onOutput: (chunk) => {
      tail = (tail + chunk).slice(-4000);
    },
  });
  const code = await run.finished;
  check(code === 0, `gradlew build завершился с кодом ${code}`);
  if (code !== 0) {
    log(tail);
  }
}

await checkBlockbench();
await checkNaming();

log("");
if (problems.length > 0) {
  console.error(`ПРОВАЛ: ${problems.length} проверок не пройдено`);
  process.exit(5);
}
console.log("УСПЕХ: генератор отдаёт рабочие проекты во всех комбинациях.");
