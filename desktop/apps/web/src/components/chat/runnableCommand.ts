export type CommandShell = "default" | "powershell" | "cmd" | "bash";

export interface RunnableCommand {
  readonly command: string;
  readonly shell: CommandShell;
}

const POSIX = /^(?:sh|bash|zsh|fish|shell|shellscript)$/;
const POWERSHELL = /^(?:powershell|pwsh|ps|ps1)$/;
const CMD = /^(?:cmd|bat|batch|dos)$/;
const SESSION =
  /^(?:console|terminal|shell-?session|sh-?session|powershell-?session|pwsh-?session)$/;
const UNLABELED = /^(?:text|txt|plaintext|plain)?$/;

const PROMPT =
  /^(?:PS(?: [A-Za-z]:[^>]*)?>|[A-Za-z]:\\[^>]*>|[\w.-]+@[\w.-]+:[^$#]*[$#]|[$❯])\s+(?=\S)/;
// An unlabeled block is usually output, so every line has to start like a command.
const COMMAND_START =
  /^(?:sudo\s+)?(?:(?:\.{1,2}[\\/])[\w.\\/-]+|&\s*["'][^"']+["']|[A-Za-z]:\\\S+\.(?:exe|cmd|bat|ps1)|[\w.-]+\.(?:exe|cmd|bat|ps1|sh)|(?:Add|Clear|Copy|Disable|Enable|Expand|Get|Import|Install|Invoke|Move|New|Remove|Rename|Resolve|Restart|Set|Start|Stop|Test|Uninstall|Update|Write)-[A-Z]\w+|(?:npm|npx|pnpm|yarn|bun|bunx|deno|node|python3?|py|pip3?|uv|uvx|cargo|rustup|go|dotnet|java|javac|mvn|gradle|git|gh|docker|kubectl|ssh|scp|curl|wget|winget|choco|scoop|brew|apt|apt-get|make|cmake|adb|ffmpeg|tar|cd|mkdir|cp|mv|rm|ls|dir|cat|echo|code|wsl|ping|ipconfig|netsh|sc|reg|schtasks|sfc|dism|chkdsk|taskkill|tasklist|systemctl|claude|codex))(?=\s|$)/i;
// Syntax Windows PowerShell rejects or reads differently.
const BASH_ONLY =
  /&&|\|\||<<|\\\n|\[\[|\$\{|(?:^|\n)\s*(?:export|source|sudo|unset)\s|(?:^|\n)\s*[A-Z_][A-Z0-9_]*=\S*\s+\S|(?:^|[\s"'])\/[a-z]\/|2>&1\s*\||>\s*\/dev\/null/;

/** The command a chat code block holds, and where it runs. Null when it is not clearly one. */
export function runnableCommand(code: string, label: string): RunnableCommand | null {
  const language = label.toLowerCase();
  const known =
    POSIX.test(language) ||
    POWERSHELL.test(language) ||
    CMD.test(language) ||
    SESSION.test(language);
  if (!known && !UNLABELED.test(language)) return null;
  // Control and invisible format characters (bidi overrides, zero-width) can make the
  // rendered command differ from what the terminal would receive.
  if (/[\p{Cc}\p{Cf}]/u.test(code.replace(/\r?\n|\t/g, " "))) return null;
  let lines = code.replace(/\r\n/g, "\n").replace(/\t/g, "    ").trim().split("\n");
  const prompted = lines.filter((line) => PROMPT.test(line));
  const powershellPrompt = prompted.some((line) => line.startsWith("PS"));
  const cmdPrompt = prompted.some((line) => /^[A-Za-z]:\\/.test(line));
  // A session shows output between its prompts.
  if (prompted.length > 0) lines = prompted.map((line) => line.replace(PROMPT, ""));
  else if (SESSION.test(language) || !known) {
    const commands = lines.filter((line) => line.trim() && !/^\s*#/.test(line));
    if (commands.length === 0 || !commands.every((line) => COMMAND_START.test(line.trim())))
      return null;
  }
  const command = lines.join("\n").trim();
  if (command.length === 0 || command.endsWith("\\") || command.endsWith("`")) return null;
  const shell: CommandShell =
    POWERSHELL.test(language) || powershellPrompt || /^p(?:ower)?sh/.test(language)
      ? "powershell"
      : CMD.test(language) || cmdPrompt
        ? "cmd"
        : BASH_ONLY.test(command)
          ? "bash"
          : "default";
  return { command, shell };
}

// PowerShell also ends a single-quoted string at typographic quotes.
const powershellString = (value: string) => `'${value.replace(/['\u2018-\u201b]/g, "$&$&")}'`;

/**
 * What to type into a terminal, whose own shell is PowerShell on Windows, else the user's.
 * Another shell gets the command with its launch: PowerShell keeps keys typed ahead for itself,
 * and changes double quotes in arguments, so the text travels in a variable or a file.
 */
export function commandTerminalInput(
  { command, shell }: RunnableCommand,
  windows: boolean,
  id: string,
): string {
  const lines = command.split("\n");
  const list = lines.map(powershellString).join(", ");
  if (windows && shell === "cmd") {
    const file = `"$env:TEMP\\stratacode-run-${id}.cmd"`;
    return `${list} | Set-Content ${file} -Encoding oem; cmd /d /c ${file}; Remove-Item ${file}`;
  }
  if (windows && shell === "bash")
    return `$env:RUN = (${list}) -join "\`n"; & "$env:ProgramFiles\\Git\\bin\\bash.exe" -c 'source <(printenv RUN)'`;
  if (!windows && shell === "powershell")
    return `pwsh -NoLogo -NoProfile -Command '${command.replaceAll("'", "'\\''")}'`;
  return lines.join("\r");
}
