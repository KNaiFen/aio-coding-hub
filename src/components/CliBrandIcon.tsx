import claudeFavicon from "../assets/brand/claude-favicon.png";
import codexLogo from "../assets/brand/codex-logo.svg";
import geminiLogo from "../assets/brand/gemini-sparkle-aurora.svg";
import grokLogo from "../assets/brand/grok-logo.svg";
import type { CliKey } from "../constants/clis";
import { cn } from "../utils/cn";

const CLI_LOGOS: Record<CliKey, string> = {
  claude: claudeFavicon,
  codex: codexLogo,
  gemini: geminiLogo,
  grok: grokLogo,
};

export function CliBrandIcon({ cliKey, className }: { cliKey: CliKey; className?: string }) {
  return (
    <img
      src={CLI_LOGOS[cliKey]}
      alt=""
      aria-hidden="true"
      className={cn(className, (cliKey === "codex" || cliKey === "grok") && "dark:invert")}
    />
  );
}
