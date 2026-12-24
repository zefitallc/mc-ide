/**
 * Пиксельный редактор текстур.
 *
 * Холст всегда 16×16 и хранится как ImageData: MC-текстуры именно такие,
 * а масштабирование делает CSS (image-rendering: pixelated). Инструменты
 * минимальные, но рабочие: карандаш, ластик, заливка, пипетка, отмена.
 * Результат уходит наружу как data: URL — сохранение на диск делает
 * вызывающая сторона (fs:writeDataUrl или elements:create).
 */
import { useEffect, useRef, useState, type CSSProperties } from "react";

const SIZE = 16;

type Tool = "pencil" | "eraser" | "fill" | "picker";

export function TextureEditor({
  initialDataUrl,
  onSave,
  saveLabel = "Сохранить",
}: {
  /** Текстура, с которой начинается редактирование. */
  initialDataUrl?: string;
  /** Вызывается на кнопку сохранения: data:image/png;base64,... */
  onSave: (dataUrl: string) => void;
  saveLabel?: string;
}) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [tool, setTool] = useState<Tool>("pencil");
  const [color, setColor] = useState("#8a3ab9");
  const [brush, setBrush] = useState(1);
  const [recent, setRecent] = useState<string[]>(["#8a3ab9", "#1e90ff", "#2ecc71", "#f1c40f", "#e74c3c", "#ffffff", "#1a1a1a"]);
  const [dirty, setDirty] = useState(false);
  const undoStack = useRef<ImageData[]>([]);
  const drawing = useRef(false);

  // Начальное содержимое: прозрачный холст или загруженная текстура.
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, SIZE, SIZE);
    if (!initialDataUrl) return;
    const image = new Image();
    image.onload = () => {
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, SIZE, SIZE);
      ctx.drawImage(image, 0, 0, SIZE, SIZE);
    };
    image.src = initialDataUrl;
    // initialDataUrl приходит один раз на открытие редактора.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const snapshot = () => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    undoStack.current.push(ctx.getImageData(0, 0, SIZE, SIZE));
    if (undoStack.current.length > 30) {
      undoStack.current.shift();
    }
  };

  const undo = () => {
    const ctx = canvas.current?.getContext("2d");
    const previous = undoStack.current.pop();
    if (!ctx || !previous) return;
    ctx.putImageData(previous, 0, 0);
  };

  const clear = () => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    snapshot();
    ctx.clearRect(0, 0, SIZE, SIZE);
    setDirty(true);
  };

  /** Координаты пикселя из события с учётом CSS-масштаба холста. */
  const pixelOf = (event: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } | null => {
    const element = canvas.current;
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    const x = Math.floor(((event.clientX - rect.left) / rect.width) * SIZE);
    const y = Math.floor(((event.clientY - rect.top) / rect.height) * SIZE);
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return null;
    return { x, y };
  };

  const pickColor = (x: number, y: number): string | null => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return null;
    const data = ctx.getImageData(x, y, 1, 1).data;
    if (data[3] === 0) return null;
    const hex = (n: number) => n.toString(16).padStart(2, "0");
    return `#${hex(data[0]!)}${hex(data[1]!)}${hex(data[2]!)}`;
  };

  const floodFill = (x: number, y: number, replacement: string) => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const image = ctx.getImageData(0, 0, SIZE, SIZE);
    const at = (px: number, py: number) => (py * SIZE + px) * 4;
    const target = image.data.slice(at(x, y), at(x, y) + 4);
    const targetKey = `${target[0]},${target[1]},${target[2]},${target[3]}`;
    const replacementRgba = colorToRgba(replacement);
    if (
      `${replacementRgba[0]},${replacementRgba[1]},${replacementRgba[2]},${replacementRgba[3]}` ===
      targetKey
    ) {
      return;
    }
    const queue: [number, number][] = [[x, y]];
    while (queue.length > 0) {
      const [cx, cy] = queue.pop()!;
      if (cx < 0 || cy < 0 || cx >= SIZE || cy >= SIZE) continue;
      const index = at(cx, cy);
      const key = `${image.data[index]},${image.data[index + 1]},${image.data[index + 2]},${image.data[index + 3]}`;
      if (key !== targetKey) continue;
      const [r, g, b, a] = replacementRgba;
      image.data[index] = r;
      image.data[index + 1] = g;
      image.data[index + 2] = b;
      image.data[index + 3] = a;
      queue.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
    }
    ctx.putImageData(image, 0, 0);
  };

  const apply = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const point = pixelOf(event);
    if (!point) return;
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    if (tool === "picker") {
      const picked = pickColor(point.x, point.y);
      if (picked) {
        setColor(picked);
        rememberColor(picked);
        setTool("pencil");
      }
      return;
    }
    if (tool === "fill") {
      snapshot();
      floodFill(point.x, point.y, color);
      setDirty(true);
      return;
    }
    if (tool === "eraser") {
      const offset = Math.floor((brush - 1) / 2);
      ctx.clearRect(point.x - offset, point.y - offset, brush, brush);
      setDirty(true);
      return;
    }
    const offset = Math.floor((brush - 1) / 2);
    ctx.fillStyle = color;
    ctx.fillRect(point.x - offset, point.y - offset, brush, brush);
    setDirty(true);
  };

  const rememberColor = (picked: string) => {
    setRecent((prev) => [picked, ...prev.filter((c) => c !== picked)].slice(0, 10));
  };

  const toDataUrl = (): string => canvas.current?.toDataURL("image/png") ?? "";

  return (
    <div className="tex-editor">
      <div className="tex-tools">
        {(
          [
            ["pencil", "✏", "Карандаш"],
            ["eraser", "◻", "Ластик"],
            ["fill", "🪣", "Заливка"],
            ["picker", "🎨", "Пипетка"],
          ] as [Tool, string, string][]
        ).map(([value, icon, title]) => (
          <button
            key={value}
            className={tool === value ? "selected" : ""}
            title={title}
            onClick={() => setTool(value)}
          >
            {icon}
          </button>
        ))}
        <input
          type="color"
          value={color}
          title="Цвет"
          onChange={(event) => {
            setColor(event.target.value);
            rememberColor(event.target.value);
          }}
        />
        <label className="tex-brush" title="Размер кисти: от одного пикселя до квадрата 4×4">
          <span>{brush} px</span>
          <input
            type="range"
            min={1}
            max={4}
            step={1}
            value={brush}
            style={{ "--fill": `${((brush - 1) / 3) * 100}%` } as CSSProperties}
            onChange={(event) => setBrush(Number(event.target.value))}
          />
        </label>
        <button title="Отменить последнее действие" onClick={undo}>
          ↩
        </button>
        <button title="Очистить холст" onClick={clear}>
          🗑
        </button>
      </div>
      <div className="tex-canvas-wrap">
        <canvas
          ref={canvas}
          width={SIZE}
          height={SIZE}
          className="tex-canvas"
          onPointerDown={(event) => {
            // Синтетические события (тесты) не имеют активного указателя —
            // захват необязателен для рисования.
            try {
              event.currentTarget.setPointerCapture(event.pointerId);
            } catch {
              // без захвата продолжаем: рисование работает и так
            }
            snapshot();
            drawing.current = true;
            apply(event);
          }}
          onPointerMove={(event) => {
            if (drawing.current && (tool === "pencil" || tool === "eraser")) {
              // Непрерывные линии рисуются без повторных снимков.
              undoStack.current.pop();
              apply(event);
            }
          }}
          onPointerUp={() => {
            drawing.current = false;
          }}
        />
      </div>
      <div className="tex-recent">
        {recent.map((value) => (
          <button
            key={value}
            className="tex-swatch"
            style={{ background: value }}
            title={value}
            onClick={() => setColor(value)}
          />
        ))}
      </div>
      <button
        className="primary"
        disabled={!dirty}
        onClick={() => onSave(toDataUrl())}
      >
        {saveLabel}
      </button>
    </div>
  );
}

function colorToRgba(color: string): [number, number, number, number] {
  const hex = color.replace("#", "");
  const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex;
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
    255,
  ];
}
