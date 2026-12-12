import { closeDesktopWindow } from "../../services/desktop/windowControls";
import { isWindowsRuntime } from "../../utils/platform";

export function MinimalWindowHeader() {
  if (!isWindowsRuntime()) return null;

  return (
    <div
      data-tauri-drag-region
      className="flex h-[38px] shrink-0 select-none items-center justify-between border-b border-line-subtle bg-titlebar pl-3"
    >
      <span
        data-tauri-drag-region
        className="text-[12.5px] font-semibold tracking-tight text-foreground"
      >
        AIO Coding Hub
      </span>
      <button
        type="button"
        aria-label="关闭窗口"
        title="关闭"
        onClick={() => void closeDesktopWindow()}
        className="inline-flex h-full w-[42px] items-center justify-center text-muted-foreground transition-colors hover:bg-[#E81123] hover:text-white"
      >
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
          <path
            d="M1.5 1.5l7 7M8.5 1.5l-7 7"
            stroke="currentColor"
            strokeWidth="1"
            strokeLinecap="square"
          />
        </svg>
      </button>
    </div>
  );
}
