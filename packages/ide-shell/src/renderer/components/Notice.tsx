/**
 * Всплывающее уведомление об ошибке.
 *
 * Показывается поверх интерфейса, а не внутри него: ошибка может
 * прийти из любого места — от главного процесса, Gradle или JDT LS —
 * и прерывать работу ради неё нельзя.
 */
import { useEffect } from "react";
import { useIdeStore } from "../store.js";

/** Через сколько ошибка исчезнет сама. Информация — дольше ошибки. */
const LIFETIME_MS: Record<"error" | "info", number> = {
  error: 15_000,
  info: 6_000,
};

export function Notice() {
  const notice = useIdeStore((state) => state.notice);
  const dismiss = useIdeStore((state) => state.dismissNotice);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(dismiss, LIFETIME_MS[notice.kind]);
    return () => window.clearTimeout(timer);
  }, [notice, dismiss]);

  if (!notice) return null;

  return (
    <div className={`notice ${notice.kind}`}>
      <div className="text">{notice.text}</div>
      <button onClick={dismiss} title="Закрыть">
        ✕
      </button>
    </div>
  );
}