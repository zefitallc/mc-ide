/**
 * Диалог создания блока или предмета — лёгкий аналог MCreator.
 *
 * Поля повторяют набор MCreator, ограниченный тем, что выражается
 * ванильным API: название в GUI, редкость, стак, зачаровываемость,
 * скорость разрушения, огнестойкость, свечение, подсказка, «остаётся
 * в сетке создания», твёрдость/сопротивление/свет/звук для блока.
 * Текстура рисуется прямо в диалоге; без неё будет заглушка.
 */
import { useEffect, useState } from "react";
import { useIdeStore } from "../store.js";
import { call } from "../lib/bridge.js";
import { parentPath } from "../lib/uri.js";
import { TextureEditor } from "./TextureEditor.js";
import type { ElementSpec } from "../../shared/api.js";

const NAME_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;

const SOUNDS: [string, string][] = [
  ["stone", "Камень"],
  ["wood", "Дерево"],
  ["dirt", "Земля"],
  ["metal", "Металл"],
  ["grass", "Трава"],
  ["glass", "Стекло"],
  ["sand", "Песок"],
  ["gravel", "Гравий"],
];

const RARITIES: [string, string][] = [
  ["common", "Обычная (белый)"],
  ["uncommon", "Необычная (жёлтый)"],
  ["rare", "Редкая (голубой)"],
  ["epic", "Эпическая (розовый)"],
];

/** Инструмент, которым блок ломается быстрее всего (тег mineable). */
const TOOLS: [string, string][] = [
  ["", "Любым (обычная скорость)"],
  ["pickaxe", "Киркой"],
  ["axe", "Топором"],
  ["shovel", "Лопатой"],
  ["hoe", "Мотыгой"],
];

/**
 * Ванильные вкладки творческого режима: значение в разметке — это id
 * вкладки в игре, а константа CreativeModeTabs выводится генератором.
 */
const VANILLA_TABS: [string, string][] = [
  ["", "Не добавлять"],
  ["building_blocks", "Строительные блоки"],
  ["colored_blocks", "Цветные блоки"],
  ["natural_blocks", "Природные блоки"],
  ["functional_blocks", "Функциональные блоки"],
  ["redstone_blocks", "Редстоун-блоки"],
  ["hotbar", "Панель быстрого доступа"],
  ["tools_and_utilities", "Инструменты и утилиты"],
  ["combat", "Бой"],
  ["food_and_drinks", "Еда и напитки"],
  ["ingredients", "Ингредиенты"],
  ["spawn_eggs", "Яйца призыва"],
  ["op_blocks", "ОП-блоки"],
  ["inventory", "Инвентарь"],
];

export function NewElementDialog({ onClose }: { onClose: () => void }) {
  const manifest = useIdeStore((state) => state.manifest);
  const projectDir = useIdeStore((state) => state.projectDir);
  const revealDirectory = useIdeStore((state) => state.revealDirectory);
  const showNotice = useIdeStore((state) => state.showNotice);
  const loadLibrary = useIdeStore((state) => state.loadLibrary);
  /** Из библиотеки: карточка, чьи характеристики правим. */
  const editing = useIdeStore((state) => state.editing);
  const clearEditing = useIdeStore((state) => state.clearEditing);
  const initial = editing?.spec;

  const [kind, setKind] = useState<"block" | "item">(editing?.kind ?? "block");
  const [name, setName] = useState(editing?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showMore, setShowMore] = useState(false);

  // --- Поля как в MCreator -------------------------------------------------
  const [displayName, setDisplayName] = useState(initial?.displayName ?? "");
  const [rarity, setRarity] = useState(initial?.rarity ?? "common");
  const [maxStackSize, setMaxStackSize] = useState(initial?.maxStackSize ?? 64);
  const [enchantability, setEnchantability] = useState(initial?.enchantability ?? 0);
  const [destroySpeed, setDestroySpeed] = useState(initial?.destroySpeed ?? 1);
  const [fireResistant, setFireResistant] = useState(initial?.fireResistant ?? false);
  const [glow, setGlow] = useState(initial?.glow ?? false);
  const [tooltip, setTooltip] = useState(initial?.tooltip ?? "");
  const [model, setModel] = useState<"flat" | "tool">(initial?.model ?? "flat");
  // Вкладка творчества: своя (общая для элементов с одним именем) или
  // добавление в существующую ванильную. Взаимоисключающие, поэтому
  // один селектор вместо двух независимых галочек. Legacy-флаг creativeTab
  // (элементы, созданные до появления creativeTabName) — это тоже своя
  // вкладка, только с названием из GUI: без этого сохранение молча
  // теряло бы вкладку старых элементов.
  const [tabMode, setTabMode] = useState<"none" | "own" | "vanilla">(() => {
    if (initial?.creativeTabName?.trim() || initial?.creativeTab) return "own";
    if (initial?.vanillaTab) return "vanilla";
    return "none";
  });
  const [ownTabName, setOwnTabName] = useState(
    // Название legacy-вкладки повторяет генератор (guiName = displayName
    // или имя реестра в PascalCase) — тогда при сохранении элемент
    // перейдёт на creativeTabName и больше не будет зависеть от флага.
    initial?.creativeTabName?.trim() ||
      (initial?.creativeTab
        ? initial.displayName?.trim() || pascalCase(editing?.name ?? "")
        : ""),
  );
  const [vanillaTab, setVanillaTab] = useState(initial?.vanillaTab ?? "");
  // --- Только блок ---------------------------------------------------------
  const [hardness, setHardness] = useState(initial?.hardness ?? 1.5);
  const [resistance, setResistance] = useState(initial?.resistance ?? 6);
  const [lightLevel, setLightLevel] = useState(initial?.lightLevel ?? 0);
  const [sound, setSound] = useState(initial?.sound ?? "stone");
  const [requiresCorrectTool, setRequiresCorrectTool] = useState(
    initial?.requiresCorrectTool ?? false,
  );
  const [tool, setTool] = useState<string>(initial?.tool ?? "");
  // --- Текстура ------------------------------------------------------------
  const [textureDataUrl, setTextureDataUrl] = useState<string | null>(
    initial?.textureDataUrl ?? null,
  );
  const [showTexture, setShowTexture] = useState(false);
  const [textureSaved, setTextureSaved] = useState(Boolean(initial?.textureDataUrl));
  // --- Модель ----------------------------------------------------------------
  /** Откуда модель: процедурная куб-заглушка или импорт из Blockbench. */
  const [modelSource, setModelSource] = useState<"generated" | "blockbench">(
    initial?.modelSource === "blockbench" ? "blockbench" : "generated",
  );
  const [blockbenchNote, setBlockbenchNote] = useState<string | null>(null);
  const [bbBusy, setBbBusy] = useState(false);
  /** Файлы, записанные импортом до создания элемента: имя, под которым
   *  они уже лежат в проекте, и сами файлы — если диалог закроют без
   *  «Создать», их надо убрать, иначе в проекте останутся модель и
   *  текстуры без класса и записей. */
  const [stagedImport, setStagedImport] = useState<{ name: string; files: string[] } | null>(null);

  // Импорт привязан к имени: под другим именем файлов модели нет, и
  // сохранение с modelSource "blockbench" оставило бы блокстейт без
  // модели. При смене имени возвращаемся к процедурной модели.
  useEffect(() => {
    if (!stagedImport) return;
    if (stagedImport.name === name.trim()) {
      setModelSource("blockbench");
      return;
    }
    setModelSource("generated");
    setBlockbenchNote(
      "Имя изменилось после импорта — модель будет процедурной. Файлы старого имени удалятся при закрытии диалога.",
    );
  }, [name, stagedImport]);

  const supported = manifest?.loader === "fabric" || manifest?.loader === "neoforge";
  const nameOk = NAME_PATTERN.test(name);
  const isEdit = editing !== null;

  const buildSpec = (): ElementSpec => {
    const spec: ElementSpec = {};
    if (displayName.trim()) spec.displayName = displayName.trim();
    if (rarity !== "common") spec.rarity = rarity as ElementSpec["rarity"];
    if (maxStackSize !== 64) spec.maxStackSize = maxStackSize;
    if (enchantability > 0) spec.enchantability = enchantability;
    if (destroySpeed !== 1) spec.destroySpeed = destroySpeed;
    if (fireResistant) spec.fireResistant = true;
    if (glow) spec.glow = true;
    if (tooltip.trim()) spec.tooltip = tooltip.trim();
    if (tabMode === "own") {
      spec.creativeTabName = ownTabName.trim() || displayName.trim() || "Моя вкладка";
    } else if (tabMode === "vanilla" && vanillaTab) {
      spec.vanillaTab = vanillaTab;
    }
    if (kind === "item" && model === "tool") spec.model = "tool";
    if (textureSaved && textureDataUrl) spec.textureDataUrl = textureDataUrl;
    if (modelSource === "blockbench") spec.modelSource = "blockbench";
    if (kind === "block") {
      // Твёрдость и сопротивление пишем всегда, даже равные дефолтам
      // диалога: иначе не тронутые поля не попадут в spec, цепочка
      // молчит, а ванильный Properties.of() даёт 0/0 — блок окажется
      // травой вместо показанных в форме 1.5/6.
      spec.hardness = hardness;
      spec.resistance = resistance;
      if (lightLevel > 0) spec.lightLevel = lightLevel;
      if (sound !== "stone") spec.sound = sound;
      if (requiresCorrectTool) spec.requiresCorrectTool = true;
      if (tool) spec.tool = tool as NonNullable<ElementSpec["tool"]>;
    }
    return spec;
  };

  /** Импорт модели из Blockbench: файл выбирает главный процесс. */
  const importBlockbench = async () => {
    if (!projectDir || !nameOk || bbBusy) return;
    setBbBusy(true);
    setError(null);
    setBlockbenchNote(null);
    try {
      const result = await call("blockbench:importModel", {
        projectDir,
        kind,
        name: name.trim(),
      });
      if (result.canceled) return;
      setModelSource("blockbench");
      setStagedImport((prev) => ({
        name: name.trim(),
        files: [...(prev?.files ?? []), ...result.imported],
      }));
      setBlockbenchNote(
        result.missingTextures.length > 0
          ? `Импортировано файлов: ${result.imported.length}. Не найдены PNG текстур: ${result.missingTextures.join(", ")} — они сохранили исходные ссылки.`
          : `Импортировано файлов: ${result.imported.length}. Модель и текстуры больше не перезаписываются при сохранении.`,
      );
      showNotice("info", "Модель из Blockbench добавлена в проект.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBbBusy(false);
    }
  };

  /** Открыть модель элемента в Blockbench (или показать файл в проводнике). */
  const openInBlockbench = async () => {
    if (!projectDir || !nameOk || bbBusy) return;
    setBbBusy(true);
    setError(null);
    try {
      const result = await call("blockbench:open", {
        projectDir,
        kind,
        name: name.trim(),
      });
      showNotice(
        "info",
        result.opened
          ? "Проект модели открыт в Blockbench. По завершении: Файл → Экспортировать → Java Block/Item, затем «Импортировать из Blockbench…»."
          : "Blockbench не найден в системе — файл модели выделен в проводнике. Откройте его в Blockbench (Файл → Открыть) и экспортируйте обратно как Java Block/Item.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBbBusy(false);
    }
  };

  /** Закрытие диалога: у нового элемента убираем записанные импортом файлы. */
  const closeDialog = async () => {
    if (!isEdit && stagedImport?.files.length && projectDir) {
      await call("blockbench:discard", { projectDir, files: stagedImport.files }).catch(() => {});
    }
    setStagedImport(null);
    clearEditing();
    onClose();
  };

  const create = async () => {
    if (!projectDir || !manifest || !nameOk || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { created } = await call("elements:create", {
        projectDir,
        kind,
        name: name.trim(),
        spec: buildSpec(),
        // В режиме библиотеки файлы уже существуют и должны обновиться,
        // а не вызвать ошибку «Файл уже существует».
        overwrite: isEdit,
      });
      // Раскрываем ВСЮ цепочку предков каждого созданного файла — от
      // корня до каталога. Родителей-файлов недостаточно: findNode не
      // найдёт узел, чья родительская цепочка ещё не загружена, и
      // reveal для него станет тихим no-op.
      const dirs = new Set<string>([projectDir]);
      for (const file of created) {
        let current = parentPath(file);
        while (current) {
          dirs.add(joinProject(projectDir, current));
          current = parentPath(current);
        }
      }
      const ordered = [...dirs].sort((a, b) => a.split("\\").length - b.split("\\").length);
      for (const dir of ordered) {
        await revealDirectory(dir);
      }
      showNotice("info", isEdit ? `Обновлено файлов: ${created.length}` : `Создано файлов: ${created.length}`);
      await loadLibrary();
      setStagedImport(null);
      clearEditing();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const numberField = (
    label: string,
    value: number,
    setValue: (n: number) => void,
    min: number,
    max: number,
    step = 1,
  ) => (
    <div className="field">
      <label>{label}</label>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(event) => {
          const parsed = Number(event.target.value);
          if (Number.isFinite(parsed)) setValue(parsed);
        }}
      />
    </div>
  );

  const checkbox = (label: string, value: boolean, setValue: (v: boolean) => void) => (
    <label className="element-checkbox">
      <input type="checkbox" checked={value} onChange={(event) => setValue(event.target.checked)} />
      <span>{label}</span>
    </label>
  );

  return (
    <div
      className="wizard-backdrop"
      onClick={() => void closeDialog()}
    >
      <div className="wizard" onClick={(event) => event.stopPropagation()}>
        <header>
          <h2>
            {isEdit
              ? `Редактирование: ${editing.name}`
              : `Новый ${kind === "block" ? "блок" : "предмет"}`}
          </h2>
        </header>
        <div className="body">
          {!supported && (
            <div className="problems">
              Создание блоков и предметов работает только в модах
              Fabric и NeoForge. Этот проект — {manifest?.loader ?? "?"}.
            </div>
          )}
          <div className="field">
            <label>Тип</label>
            <div className="loader-picker">
              <button
                className={kind === "block" ? "selected" : ""}
                // Тип у элемента не меняется: блок и предмет — разные
                // наборы файлов, а переносить их между видами диалог не умеет.
                disabled={isEdit}
                onClick={() => setKind("block")}
              >
                <span className="loader-title">Блок</span>
                <span className="loader-note">С текстурой, моделью и выпадением</span>
              </button>
              <button
                className={kind === "item" ? "selected" : ""}
                disabled={isEdit}
                onClick={() => setKind("item")}
              >
                <span className="loader-title">Предмет</span>
                <span className="loader-note">С текстурой и моделью</span>
              </button>
            </div>
          </div>
          <div className="field">
            <label>Текстура</label>
            {modelSource === "blockbench" ? (
              <div className="hint">
                Текстуры импортированы вместе с моделью Blockbench — рисовать
                их в диалоге не нужно: нарисованная картинка при сохранении
                не используется.
              </div>
            ) : !showTexture ? (
              <div className="tex-row">
                <img
                  className="tex-thumb"
                  src={textureSaved && textureDataUrl ? textureDataUrl : undefined}
                  alt=""
                />
                <div>
                  <div className="hint">
                    {textureSaved
                      ? "Текстура нарисована — попадёт в проект вместо заглушки."
                      : "Текстура не нарисована — будет сгенерирована заглушка 16×16."}
                  </div>
                  <button onClick={() => setShowTexture(true)}>Нарисовать…</button>
                </div>
              </div>
            ) : (
              <div className="tex-dialog">
                <TextureEditor
                  initialDataUrl={textureSaved ? (textureDataUrl ?? undefined) : undefined}
                  saveLabel="Готово"
                  onSave={(dataUrl) => {
                    setTextureDataUrl(dataUrl);
                    setTextureSaved(true);
                    setShowTexture(false);
                  }}
                />
                <button
                  onClick={() => setShowTexture(false)}
                >
                  Отмена
                </button>
              </div>
            )}
          </div>
          <div className="field">
            <label>Модель</label>
            <div className="bb-row">
              <button
                onClick={() => void importBlockbench()}
                disabled={!supported || !nameOk || bbBusy || busy}
                title="Загрузить экспорт Blockbench (Java Block/Item): модель и текстуры лягут в assets мода"
              >
                Импортировать из Blockbench…
              </button>
              <button
                onClick={() => void openInBlockbench()}
                disabled={!supported || !nameOk || bbBusy || busy}
                title="Собрать .bbmodel из текущей модели и открыть в Blockbench"
              >
                Открыть в Blockbench…
              </button>
            </div>
            {!isEdit && !nameOk && (
              <div className="hint">
                Укажите имя реестра — файлы модели и текстур лягут под ним.
              </div>
            )}
            {modelSource === "blockbench" ? (
              <div className="hint">
                Модель и текстуры — из Blockbench: при сохранении генератор
                их не перезаписывает.
                {isEdit && (
                  <>
                    {" "}
                    <button className="link" onClick={() => setModelSource("generated")}>
                      Вернуть сгенерированную модель
                    </button>
                  </>
                )}
              </div>
            ) : (
              <div className="hint">
                Процедурная куб-модель с нарисованной текстурой. «Открыть в
                Blockbench…» соберёт .bbmodel для детализации формы.
              </div>
            )}
            {blockbenchNote && (
              <div className="hint" role="status">
                {blockbenchNote}
              </div>
            )}
          </div>
          <div className="form-row">
            <div className="field">
              <label>Имя реестра</label>
              <input
                className={name !== "" && !nameOk ? "invalid" : ""}
                value={name}
                placeholder="например, coal_brick"
                // Имя — ключ и библиотеки, и всех файлов: в режиме
                // редактирования оно неизменяемо.
                disabled={!supported || isEdit}
                onChange={(event) => setName(event.target.value)}
              />
              <div className="hint">
                {isEdit
                  ? "Имя не меняется: оно — ключ всех файлов элемента."
                  : "Строчная латиница, цифры, подчёркивание."}
              </div>
            </div>
            <div className="field">
              <label>Название в GUI</label>
              <input
                value={displayName}
                placeholder="например, Угольный кирпич"
                disabled={!supported}
                onChange={(event) => setDisplayName(event.target.value)}
              />
              <div className="hint">Показывается в игре (lang).</div>
            </div>
          </div>

          <div className="form-row">
            <div className="field">
              <label>Редкость</label>
              <select value={rarity} disabled={!supported} onChange={(event) => setRarity(event.target.value as typeof rarity)}>
                {RARITIES.map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Макс. размер стака</label>
              <input
                type="number"
                value={maxStackSize}
                min={1}
                max={64}
                disabled={!supported}
                onChange={(event) => {
                  const parsed = Number(event.target.value);
                  if (Number.isFinite(parsed)) setMaxStackSize(Math.min(64, Math.max(1, Math.round(parsed))));
                }}
              />
            </div>
          </div>

          {kind === "block" && (
            <>
              <div className="form-row">
                {numberField("Твёрдость (скорость разрушения)", hardness, setHardness, 0, 50, 0.5)}
                {numberField("Сопротивление взрыву", resistance, setResistance, 0, 1200, 0.5)}
              </div>
              <div className="form-row">
                {numberField("Уровень света (0–15)", lightLevel, (n) => setLightLevel(Math.round(n)), 0, 15)}
                <div className="field">
                  <label>Звук</label>
                  <select value={sound} disabled={!supported} onChange={(event) => setSound(event.target.value)}>
                    {SOUNDS.map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </div>
              </div>
              {checkbox("Для выпадения нужен правильный инструмент", requiresCorrectTool, setRequiresCorrectTool)}
              {requiresCorrectTool && !tool && (
                // Правильный инструмент определяется тегом mineable:
                // без него дроп невозможен в принципе, и молчание здесь
                // превращало бы блок в невосприимчивый к добыче.
                <div className="hint" role="alert">
                  Инструмент не выбран — блок будет ломаться, но не выпадать.
                  Выберите инструмент ниже или снимите галочку.
                </div>
              )}
              <div className="field">
                <label>Быстрое разрушение инструментом</label>
                <select value={tool} disabled={!supported} onChange={(event) => setTool(event.target.value)}>
                  {TOOLS.map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
                <div className="hint">
                  Попадает в тег mineable: выбранный инструмент ломает блок быстрее,
                  остальные — с обычной скоростью.
                </div>
              </div>
            </>
          )}

          <button className="element-more" onClick={() => setShowMore((v) => !v)}>
            {showMore ? "Скрыть дополнительные свойства" : "Дополнительные свойства…"}
          </button>
          {showMore && (
            <div className="element-extra">
              <div className="form-row">
                {numberField("Зачаровываемость", enchantability, (n) => setEnchantability(Math.round(n)), 0, 30)}
                {numberField("Скорость разрушения блоков", destroySpeed, setDestroySpeed, 0.1, 100, 0.1)}
              </div>
              {kind === "item" && (
                <div className="field">
                  <label>Модель предмета</label>
                  <select value={model} disabled={!supported} onChange={(event) => setModel(event.target.value as "flat" | "tool")}>
                    <option value="flat">Плоский (в инвентаре)</option>
                    <option value="tool">Инструмент (в руке)</option>
                  </select>
                </div>
              )}
              {checkbox("Невосприимчив к огню и лаве", fireResistant, setFireResistant)}
              {checkbox("Эффект свечения (зачарованный вид)", glow, setGlow)}
              <div className="field">
                <label>Вкладка творческого режима</label>
                <select
                  value={tabMode}
                  disabled={!supported}
                  onChange={(event) => setTabMode(event.target.value as "none" | "own" | "vanilla")}
                >
                  <option value="none">Не добавлять</option>
                  <option value="own">Создать свою вкладку</option>
                  <option value="vanilla">Добавить в ванильную вкладку</option>
                </select>
              </div>
              {tabMode === "own" && (
                <div className="field">
                  <label>Название своей вкладки</label>
                  <input
                    value={ownTabName}
                    placeholder="например, Мои блоки"
                    disabled={!supported}
                    onChange={(event) => setOwnTabName(event.target.value)}
                  />
                  <div className="hint">
                    Вкладка общая для всех элементов с этим названием и
                    создаётся один раз.
                  </div>
                </div>
              )}
              {tabMode === "vanilla" && (
                <div className="field">
                  <label>Ванильная вкладка</label>
                  <select
                    value={vanillaTab}
                    disabled={!supported}
                    onChange={(event) => setVanillaTab(event.target.value)}
                  >
                    {VANILLA_TABS.map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                  <div className="hint">
                    Предмет появится в конец выбранной вкладки.
                  </div>
                </div>
              )}
              <div className="field">
                <label>Подсказка при наведении</label>
                <input
                  value={tooltip}
                  placeholder="Дополнительная строка в описании"
                  disabled={!supported}
                  onChange={(event) => setTooltip(event.target.value)}
                />
              </div>
            </div>
          )}

          {error && <div className="create-error">{error}</div>}
        </div>
        <footer>
          <button
            onClick={() => void closeDialog()}
            disabled={busy}
          >
            Отмена
          </button>
          <button
            className="primary"
            onClick={() => void create()}
            disabled={!supported || !nameOk || busy}
          >
            {busy ? "Сохраняем…" : isEdit ? "Сохранить" : "Создать"}
          </button>
        </footer>
      </div>
    </div>
  );
}

function joinProject(projectDir: string, relative: string): string {
  if (relative === "") return projectDir;
  return `${projectDir}\\${relative}`;
}

/**
 * Имя в PascalCase — повторение одноимённой функции генератора.
 *
 * Нужно только для инициализации legacy-вкладки при редактировании:
 * форма должна показать ровно то название, которое генератор вывел бы
 * из имени реестра, иначе сохранение молча переименовало бы вкладку.
 */
function pascalCase(name: string): string {
  return name
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}
