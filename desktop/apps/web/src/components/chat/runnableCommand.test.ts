import { describe, expect, it } from "vite-plus/test";

import { commandTerminalInput, runnableCommand } from "./runnableCommand";

describe("runnableCommand", () => {
  it.each([
    ["powershell", "Get-Process brave | Stop-Process\n", "powershell"],
    ["ps1", "winget upgrade --all\n", "powershell"],
    ["PowerShell", "$x = 1\nWrite-Host $x\n", "powershell"],
    ["cmd", "ipconfig /flushdns\n", "cmd"],
    ["bat", "sfc /scannow\n", "cmd"],
    ["bash", "npm install\nnpm test\n", "default"],
    ["bash", "cd app && npm test\n", "bash"],
    ["sh", "curl -s x \\\n  -o y\n", "bash"],
    ["", "winget install Git.Git\n", "default"],
    ["text", "Get-ChildItem -Recurse\n", "default"],
    ["", "# update first\ngit pull\n.\\build.ps1 -Release\n", "default"],
  ])("offers to run a %s block", (language, code, shell) => {
    expect(runnableCommand(code, language)).toEqual({ command: code.trim(), shell });
  });

  it("runs only the commands of a session, without prompts or output", () => {
    expect(runnableCommand("$ npm test\n12 passed\n$ git push\n", "console")).toEqual({
      command: "npm test\ngit push",
      shell: "default",
    });
    expect(runnableCommand("PS C:\\Users\\me> Get-Date\nThursday\n", "")).toEqual({
      command: "Get-Date",
      shell: "powershell",
    });
    expect(runnableCommand("C:\\Users\\me> dir\n", "text")?.shell).toBe("cmd");
  });

  it.each([
    ["", "Installed 0.5.15 in 4 seconds\n"],
    ["", "npm install finished\nEverything is up to date\n"],
    ["text", "src/index.ts\nsrc/app.ts\n"],
    ["ts", "npm.run()\n"],
    ["json", '{"scripts":{}}\n'],
    ["console", "12 passed, 0 failed\n"],
    ["bash", "echo ok\u202e # hidden\n"],
    ["bash", "echo \u001b[2J\n"],
    ["bash", "npm run build \\\n"],
    ["bash", "\n"],
  ])("does not offer to run other %s blocks", (language, code) => {
    expect(runnableCommand(code, language)).toBeNull();
  });

  it("starts the shell the command was written for", () => {
    const input = (
      shell: "cmd" | "bash" | "powershell" | "default",
      windows: boolean,
      command = "one\ntwo",
    ) => commandTerminalInput({ command, shell }, windows, "1");
    expect(input("default", true)).toBe("one\rtwo");
    expect(input("powershell", true)).toBe("one\rtwo");
    expect(input("bash", false)).toBe("one\rtwo");
    const file = '"$env:TEMP\\stratacode-run-1.cmd"';
    expect(input("cmd", true, "echo it's")).toBe(
      `'echo it''s' | Set-Content ${file} -Encoding oem; cmd /d /c ${file}; Remove-Item ${file}`,
    );
    expect(input("bash", true)).toBe(
      "$env:RUN = ('one', 'two') -join \"`n\"; " +
        "& \"$env:ProgramFiles\\Git\\bin\\bash.exe\" -c 'source <(printenv RUN)'",
    );
    // A typographic quote would otherwise end the string and run the rest.
    expect(input("bash", true, "echo \u2019; calc")).toContain("('echo \u2019\u2019; calc')");
    expect(input("powershell", false, "echo 'a'")).toBe(
      "pwsh -NoLogo -NoProfile -Command 'echo '\\''a'\\'''",
    );
  });
});
