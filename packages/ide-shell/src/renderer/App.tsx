/**
 * Корневой компонент: переключает три экрана приложения.
 */
import { useEffect } from "react";
import { useIdeStore } from "./store.js";
import { WelcomeScreen } from "./components/WelcomeScreen.js";
import { NewProjectWizard } from "./components/NewProjectWizard.js";
import { ProjectWorkspace } from "./components/ProjectWorkspace.js";
import { SettingsDialog } from "./components/SettingsDialog.js";
import { SnippetDialog } from "./components/SnippetDialog.js";
import { GuiStudio } from "./components/GuiStudio.js";
import { Notice } from "./components/Notice.js";

export function App() {
  const view = useIdeStore((state) => state.view);
  const guiStudioOpen = useIdeStore((state) => state.guiStudioOpen);
  const loadRecent = useIdeStore((state) => state.loadRecent);
  const loadSettings = useIdeStore((state) => state.loadSettings);

  useEffect(() => {
    void loadRecent();
  }, [loadRecent]);

  // Оформление читается до первого кадра содержимого: иначе окно
  // мигнуло бы тёмным при запущенной светлой теме.
  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  return (
    <>
      {view === "welcome" && <WelcomeScreen />}
      {view === "wizard" && <NewProjectWizard />}
      {view === "project" && <ProjectWorkspace />}
      <SettingsDialog />
      <SnippetDialog />
      {guiStudioOpen && <GuiStudio />}
      <Notice />
    </>
  );
}