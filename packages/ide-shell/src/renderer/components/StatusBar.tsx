/**
 * Строка состояния: что сейчас происходит с проектом.
 *
 * Отдельно показываем состояние языкового сервера: пока идёт импорт,
 * подсказок ещё нет, и это должно быть видно, а не ощущаться как
 * «автодополнение сломано».
 */
import { useIdeStore } from "../store.js";
import type { JavaServerState } from "../../shared/api.js";

const STATE_TEXT: Record<JavaServerState, { label: string; className: string }> = {
  stopped: { label: "редактор выключен", className: "" },
  installing: { label: "скачиваем язык для Java", className: "busy" },
  starting: { label: "запускаем редактор", className: "busy" },
  initializing: { label: "редактор запускается", className: "busy" },
  importing: { label: "импортируем проект", className: "busy" },
  ready: { label: "подсказки готовы", className: "ready" },
  crashed: { label: "редактор упал, перезапускаем", className: "error" },
};

export function StatusBar() {
  const manifest = useIdeStore((state) => state.manifest);
  const serverState = useIdeStore((state) => state.serverState);
  const progress = useIdeStore((state) => state.progress);
  const gradleRunning = useIdeStore((state) => state.gradleRunning);
  const gradleTask = useIdeStore((state) => state.gradleTask);
  const sandboxRunning = useIdeStore((state) => state.sandboxRunning);
  const files = useIdeStore((state) => state.files);

  const state = STATE_TEXT[serverState];
  const dirtyCount = files.filter((file) => file.dirty).length;
  // У датапака нет ни Java, ни языкового сервера: вместо «редактор
  // выключен» честнее показать формат пакета.
  const isDatapack = manifest?.loader === "datapack";

  return (
    <div className="statusbar">
      {manifest && "javaVersion" in manifest.toolchain && (
        <span>
          Java {manifest.toolchain.javaVersion} · Gradle под Java{" "}
          {manifest.toolchain.gradleRuntimeJava}
        </span>
      )}

      {manifest && "packFormat" in manifest.toolchain && (
        <span>
          формат пакета {manifest.toolchain.packFormat}
          {manifest.toolchain.packFormatMinor > 0
            ? `.${manifest.toolchain.packFormatMinor}`
            : ""}
        </span>
      )}

      {!isDatapack && (
        <span className={state.className}>
          {state.label}
          {serverState === "importing" && progress?.message
            ? `: ${progress.message}`
            : ""}
        </span>
      )}

      {gradleRunning && (
        <span className="busy">выполняется {gradleTask}…</span>
      )}

      {sandboxRunning && <span className="busy">программа работает…</span>}

      <div className="spacer" />

      {dirtyCount > 0 && <span>{dirtyCount} несохранённых</span>}
      {/* У песочницы modId — служебный slug, пользователю он ничего не
          говорит: настоящего мода здесь нет. */}
      {manifest && manifest.loader !== "sandbox" && <span>{manifest.modId}</span>}
    </div>
  );
}