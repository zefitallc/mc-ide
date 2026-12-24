/**
 * Точка входа renderer.
 *
 * Monaco подключается целиком: подмодули весят больше, чем экономия на
 * неиспользуемых языках, а требование «подсказки по Minecraft» означает
 * работу со всем, что касается Java и Gradle.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Спецификатор без префикса esm/vs: именно так его объявляет карта
// exports пакета monaco-editor. Путь с esm/vs внутри будет разрешён
// в esm/vs/esm/vs и не найден.
import "monaco-editor/editor/editor.api.js";
import { App } from "./App.js";
import "./index.css";

const container = document.getElementById("root");
if (!container) {
  throw new Error("Не найден корневой элемент #root");
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);