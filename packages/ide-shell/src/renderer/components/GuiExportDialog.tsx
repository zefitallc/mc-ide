/**
 * Диалог экспорта GUI-студии.
 *
 * Показывает три представления одного интерфейса — промпт для
 * нейросети, Java-код и JSON-схему — и умеет сохранить выбранное
 * файлом или собрать всё разом в ZIP-архив (с превью и картинками).
 */
import { useEffect, useMemo, useState } from "react";
import { call } from "../lib/bridge.js";
import { useIdeStore } from "../store.js";
import type { GuiDesign, GuiRaster } from "../lib/gui-types.js";
import {
  buildGuiExport,
  buildZipFiles,
  defaultClassName,
  safeNamespace,
  slugifyName,
  type GuiExportOptions,
} from "../lib/gui-export.js";
import { collectImageSources, loadImages, renderDesignPng } from "../lib/gui-render.js";

type Tab = "ai" | "java" | "json" | "description";

const TABS: Array<{ id: Tab; label: string; hint: string }> = [
  { id: "ai", label: "Для нейросети", hint: "Описание + JSON + Java — готовый промпт" },
  { id: "java", label: "Java-код", hint: "Класс меню для Bukkit/Paper" },
  { id: "json", label: "JSON-схема", hint: "Полное описание слоёв для программ" },
  { id: "description", label: "Описание", hint: "Текстовое ТЗ без кода" },
];

export type GuiExportTab = Tab;

function loadDataUrl(dataUrl: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = dataUrl;
  });
}

/** Любую картинку (JPEG/WebP/GIF) перекодировать в PNG для архива. */
async function toPngDataUrl(dataUrl: string): Promise<string> {
  const image = await loadDataUrl(dataUrl);
  if (!image || image.naturalWidth === 0) return dataUrl;
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return dataUrl;
  ctx.drawImage(image, 0, 0);
  return canvas.toDataURL("image/png");
}

export function GuiExportDialog({
  design,
  raster,
  layoutImages,
  onClose,
  onOpenAi,
  initialTab = "ai",
}: {
  design: GuiDesign;
  raster: GuiRaster;
  /** Загруженные картинки из редактора: нужны, чтобы превью не ждало загрузки. */
  layoutImages: Map<string, HTMLImageElement>;
  onClose: () => void;
  onOpenAi: () => void;
  initialTab?: GuiExportTab;
}) {
  const showNotice = useIdeStore((state) => state.showNotice);
  const projectDir = useIdeStore((state) => state.projectDir);
  const prefillAi = useIdeStore((state) => state.prefillAi);

  const [tab, setTab] = useState<Tab>(initialTab);
  const [options, setOptions] = useState<GuiExportOptions>(() => ({
    packageName: "com.example.gui",
    className: defaultClassName(design.name),
    namespace: safeNamespace(design.name),
  }));
  const [busy, setBusy] = useState<null | "zip" | "save" | "copy">(null);
  const [preview, setPreview] = useState<string>("");

  const exported = useMemo(() => buildGuiExport(design, options), [design, options]);

  const activeText =
    tab === "ai"
      ? exported.prompt
      : tab === "java"
        ? exported.java
        : tab === "json"
          ? exported.json
          : exported.description;

  // Небольшое превью в шапке диалога: видно, что именно уйдёт в архив.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const loaded = await loadImages(collectImageSources(design));
      for (const [source, image] of loaded) {
        if (!layoutImages.has(source)) layoutImages.set(source, image);
      }
      const png = await renderDesignPng(
        design,
        raster,
        { elements: true },
        new Map([...layoutImages, ...loaded]),
      );
      if (!cancelled) setPreview(png);
    })();
    return () => {
      cancelled = true;
    };
  }, [design, raster, layoutImages]);

  // Esc закрывает диалог.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const copyActive = async () => {
    setBusy("copy");
    try {
      await navigator.clipboard.writeText(activeText);
      showNotice("info", "Текст скопирован в буфер обмена.");
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const fileForTab = (): string => {
    const slug = slugifyName(design.name);
    if (tab === "java") return `${exported.options.className}.java`;
    if (tab === "json") return `${slug}.gui.json`;
    if (tab === "description") return `${slug}-description.md`;
    return "README.md";
  };

  const saveActive = async () => {
    setBusy("save");
    try {
      const result = await call("gui:saveExportFile", {
        defaultName: fileForTab(),
        content: activeText,
        encoding: "utf8",
        defaultDir: projectDir ?? undefined,
      });
      if (result.canceled) return;
      showNotice("info", `Файл сохранён: ${result.savedPath ?? fileForTab()}`);
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const saveZip = async () => {
    setBusy("zip");
    try {
      const loaded = await loadImages(collectImageSources(design));
      const allImages = new Map([...layoutImages, ...loaded]);
      const previewPng = await renderDesignPng(design, raster, { elements: true }, allImages);
      const texturePng = await renderDesignPng(design, raster, { elements: false }, allImages);
      const imagePngs: Array<{ path: string; dataUrl: string }> = [];
      for (const image of exported.images) {
        imagePngs.push({ path: image.path, dataUrl: await toPngDataUrl(image.src) });
      }
      const files = buildZipFiles(design, exported, {
        previewPng,
        texturePng,
        images: imagePngs,
      });
      const result = await call("gui:exportZip", {
        defaultName: `${slugifyName(design.name)}-gui.zip`,
        files,
        defaultDir: projectDir ?? undefined,
      });
      if (result.canceled) return;
      showNotice("info", `ZIP-архив сохранён: ${result.savedPath ?? ""}`);
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const sendToAi = async () => {
    try {
      await navigator.clipboard.writeText(exported.prompt);
    } catch {
      // Буфер может быть недоступен — текст всё равно попадёт в поле ввода.
    }
    if (projectDir) {
      prefillAi(exported.prompt);
      onClose();
      onOpenAi();
      showNotice("info", "Промпт вставлен в поле ввода нейросети — дополните и отправьте.");
    } else {
      showNotice("info", "Промпт скопирован в буфер обмена. Откройте проект, чтобы использовать панель нейросети.");
    }
  };

  const zipSummary = [
    "README.md",
    "gui.json",
    "preview.png",
    "texture.png",
    exported.javaFile,
    "resourcepack/…",
    ...exported.images.map((image) => image.path),
  ];

  return (
    <div
      className="gui-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="gui-modal" role="dialog" aria-label="Экспорт интерфейса">
        <div className="gui-modal-head">
          <div className="gui-modal-title">
            <span>Экспорт интерфейса</span>
            <span className="gui-modal-sub">{design.title}</span>
          </div>
          {preview && (
            <div className="gui-modal-preview" title="Превью того, что попадёт в архив">
              <img src={preview} alt="" />
            </div>
          )}
          <button onClick={onClose} title="Закрыть (Esc)">
            ✕
          </button>
        </div>

        <div className="gui-export-options">
          <label>
            Пакет
            <input
              value={options.packageName}
              onChange={(event) => setOptions((prev) => ({ ...prev, packageName: event.target.value }))}
              spellCheck={false}
            />
          </label>
          <label>
            Класс
            <input
              value={options.className}
              onChange={(event) => setOptions((prev) => ({ ...prev, className: event.target.value }))}
              spellCheck={false}
            />
          </label>
          <label>
            Namespace (ресурспак)
            <input
              value={options.namespace}
              onChange={(event) => setOptions((prev) => ({ ...prev, namespace: event.target.value }))}
              spellCheck={false}
            />
          </label>
        </div>

        <div className="gui-export-tabs">
          {TABS.map((item) => (
            <button
              key={item.id}
              className={tab === item.id ? "active" : ""}
              title={item.hint}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
          <div className="gui-export-tabs-spacer" />
          <span className="gui-export-hint">{TABS.find((item) => item.id === tab)?.hint}</span>
        </div>

        <pre className="gui-export-code" spellCheck={false}>
          {activeText}
        </pre>

        <div className="gui-export-foot">
          <div className="gui-export-zip-info" title={zipSummary.join("\n")}>
            ZIP: {zipSummary.length} файлов — {zipSummary.slice(0, 4).join(", ")}
            {zipSummary.length > 4 ? ", …" : ""}
          </div>
          <div className="gui-export-actions">
            <button onClick={() => void copyActive()} disabled={busy !== null}>
              {busy === "copy" ? "Копирование…" : "Копировать"}
            </button>
            <button onClick={() => void saveActive()} disabled={busy !== null}>
              {busy === "save" ? "Сохранение…" : "Сохранить файлом"}
            </button>
            <button className="primary" onClick={() => void saveZip()} disabled={busy !== null}>
              {busy === "zip" ? "Сборка ZIP…" : "Скачать ZIP"}
            </button>
            <button className="primary" onClick={() => void sendToAi()} disabled={busy !== null}>
              В чат нейросети
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
