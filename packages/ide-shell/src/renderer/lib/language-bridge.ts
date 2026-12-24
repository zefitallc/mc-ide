/**
 * Мост Monaco ↔ Eclipse JDT LS.
 *
 * Реализовано напрямую, а не через monaco-languageclient: та библиотека
 * рассчитана на веб-приложение, где рядом уже есть API Visual Studio Code,
 * и воспроизводит его внутри браузера. В Electron этот слой нужен только
 * ради вызова нашего же LSP-клиента, то есть мы бы платили за лишнюю
 * абстракцию. Здесь нужен ровно один контракт — LSP, который уже реализован.
 *
 * Провайдеры регистрируются один раз на всё приложение и читают текущий
 * проект из хранилища: Monaco не создаёт провайдер на файл, а хранители
 * Monaco живут дольше вкладок.
 */
import * as monaco from "monaco-editor";
import type { Diagnostic } from "../../shared/api.js";
import { useIdeStore } from "../store.js";
import { call } from "./bridge.js";
import { normalizeLspUri } from "./uri.js";

const LANGUAGE = "java";
const OWNER = "jdtls";

/** Пиктограммы LSP CompletionItemKind → monaco. */
const COMPLETION_KINDS: Record<string, monaco.languages.CompletionItemKind> = {
  text: monaco.languages.CompletionItemKind.Text,
  method: monaco.languages.CompletionItemKind.Method,
  function: monaco.languages.CompletionItemKind.Function,
  constructor: monaco.languages.CompletionItemKind.Constructor,
  field: monaco.languages.CompletionItemKind.Field,
  variable: monaco.languages.CompletionItemKind.Variable,
  class: monaco.languages.CompletionItemKind.Class,
  interface: monaco.languages.CompletionItemKind.Interface,
  module: monaco.languages.CompletionItemKind.Module,
  property: monaco.languages.CompletionItemKind.Property,
  value: monaco.languages.CompletionItemKind.Value,
  enum: monaco.languages.CompletionItemKind.Enum,
  keyword: monaco.languages.CompletionItemKind.Keyword,
  snippet: monaco.languages.CompletionItemKind.Snippet,
  color: monaco.languages.CompletionItemKind.Color,
  file: monaco.languages.CompletionItemKind.File,
  reference: monaco.languages.CompletionItemKind.Reference,
  folder: monaco.languages.CompletionItemKind.Folder,
  enumMember: monaco.languages.CompletionItemKind.EnumMember,
  constant: monaco.languages.CompletionItemKind.Constant,
  struct: monaco.languages.CompletionItemKind.Struct,
  event: monaco.languages.CompletionItemKind.Event,
  operator: monaco.languages.CompletionItemKind.Operator,
  typeParameter: monaco.languages.CompletionItemKind.TypeParameter,
};

let registered = false;

/** Регистрирует провайдеры. Повторные вызовы игнорируются. */
export function registerLanguageProviders(): void {
  if (registered) return;
  registered = true;

  monaco.languages.registerCompletionItemProvider(LANGUAGE, {
    triggerCharacters: [".", "@", " "],
    provideCompletionItems: async (model, position) => {
      const request = context(model);
      if (!request) return { suggestions: [] };

      const items: any = await (call as any)("lsp:completion", {
        projectDir: request.projectDir,
        uri: request.uri,
        line: position.lineNumber - 1,
        character: position.column - 1,
      });

      return {
        suggestions: (items || []).map((item: any) => ({
          label: item.label,
          kind: COMPLETION_KINDS[item.kind] ?? monaco.languages.CompletionItemKind.Text,
          detail: item.detail ?? undefined,
          documentation: item.documentation ?? undefined,
          sortText: item.sortText ?? undefined,
          insertText: item.insertText ?? item.label,
          // Список Minecraft-классов огромен: без этого Monaco
          // показывает первые 100 по алфавиту, а нужен Block.
          range: wordRange(model, position),
        })),
      };
    },
  });

  monaco.languages.registerHoverProvider(LANGUAGE, {
    provideHover: async (model, position) => {
      const request = context(model);
      if (!request) return null;

      const info = await call("lsp:hover", {
        projectDir: request.projectDir,
        uri: request.uri,
        line: position.lineNumber - 1,
        character: position.column - 1,
      });
      if (!info) return null;

      return {
        contents: [{ value: info.contents }],
        range: info.range
          ? {
              startLineNumber: info.range.start.line + 1,
              startColumn: info.range.start.character + 1,
              endLineNumber: info.range.end.line + 1,
              endColumn: info.range.end.character + 1,
            }
          : undefined,
      };
    },
  });

  monaco.languages.registerDefinitionProvider(LANGUAGE, {
    provideDefinition: async (model, position) => {
      const request = context(model);
      if (!request) return null;

      const target = await call("lsp:definition", {
        projectDir: request.projectDir,
        uri: request.uri,
        line: position.lineNumber - 1,
        character: position.column - 1,
      });
      if (!target) return null;

      return {
        uri: monaco.Uri.parse(target.uri),
        range: {
          startLineNumber: target.line + 1,
          startColumn: target.column + 1,
          endLineNumber: target.line + 1,
          endColumn: target.column + 1,
        },
      };
    },
  });
}

type RequestContext = {
  projectDir: string;
  uri: string;
};

/**
 * Общие данные запроса: проект и URI в виде, который понимает LSP.
 */
function context(model: monaco.editor.ITextModel): RequestContext | null {
  const projectDir = useIdeStore.getState().projectDir;
  if (!projectDir) return null;
  return { projectDir, uri: normalizeLspUri(model.uri.toString()) };
}

const SEVERITY: Record<string, monaco.MarkerSeverity> = {
  error: monaco.MarkerSeverity.Error,
  warning: monaco.MarkerSeverity.Warning,
  info: monaco.MarkerSeverity.Info,
  hint: monaco.MarkerSeverity.Hint,
};

/** Ставит или снимает маркеры ошибок в редакторе. */
export function applyDiagnostics(uri: string, diagnostics: Diagnostic[]): void {
  const model = monaco.editor.getModels().find(
    (item) => normalizeLspUri(item.uri.toString()) === uri,
  );
  if (!model) return;

  monaco.editor.setModelMarkers(
    model,
    OWNER,
    diagnostics.map((item) => ({
      severity: SEVERITY[item.severity] ?? monaco.MarkerSeverity.Error,
      message: item.message,
      startLineNumber: item.line,
      startColumn: item.column,
      endLineNumber: item.endLine ?? item.line,
      endColumn: item.endColumn ?? item.column + 1,
      code: item.code ?? undefined,
      source: item.source ?? undefined,
    })),
  );
}

/** Приводит URI Monaco к каноническому виду LSP. */
export { normalizeLspUri as toLspUri } from "./uri.js";
export { lspUriFromPath, pathFromLspUri } from "./uri.js";

/** Диапазон, который заменяется при вставке подсказки. */
function wordRange(
  model: monaco.editor.ITextModel,
  position: monaco.Position,
): monaco.IRange {
  const word = model.getWordUntilPosition(position);
  return {
    startLineNumber: position.lineNumber,
    endLineNumber: position.lineNumber,
    startColumn: word.startColumn,
    endColumn: word.endColumn,
  };
}