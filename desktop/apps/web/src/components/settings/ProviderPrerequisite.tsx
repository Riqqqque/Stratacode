import type { EnvironmentId, ServerProvider } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useRef, useState } from "react";
import { ExternalLinkIcon, RefreshCwIcon } from "lucide-react";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { SettingsRow } from "./settingsLayout";

const guides = {
  codex: { name: "Codex CLI", url: "https://developers.openai.com/codex/cli/" },
  claudeAgent: { name: "Claude Code", url: "https://code.claude.com/docs/en/setup" },
  opencode: { name: "OpenCode", url: "https://opencode.ai/docs/" },
};

export function missingProviderTool(provider: ServerProvider | undefined) {
  if (
    !provider?.enabled ||
    provider.installed ||
    provider.status === "disabled" ||
    provider.status === "ready" ||
    provider.modelsRetained ||
    /timed? out|timeout|has not been checked|still checking|checking provider/i.test(
      provider.message ?? "",
    )
  )
    return null;
  return Object.hasOwn(guides, provider.driver)
    ? guides[provider.driver as keyof typeof guides]
    : null;
}

export function ProviderPrerequisite({
  provider,
  environmentId,
  environmentLabel,
  managed = false,
  disabled = false,
}: {
  provider: ServerProvider;
  environmentId: EnvironmentId;
  environmentLabel: string;
  managed?: boolean;
  disabled?: boolean;
}) {
  const gt = useGT();
  const refresh = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
    reportDefect: false,
  });
  const [state, setState] = useState<"idle" | "checking" | "checked" | "failed">("idle");
  const pending = useRef(false);
  const tool = missingProviderTool(provider);
  if (!tool) return null;
  const check = async () => {
    if (pending.current || disabled) return;
    pending.current = true;
    setState("checking");
    try {
      const result = await refresh({
        environmentId,
        input: { instanceId: provider.instanceId, refreshModels: true },
      });
      setState(result._tag === "Success" ? "checked" : "failed");
    } catch {
      setState("failed");
    } finally {
      pending.current = false;
    }
  };
  return (
    <SettingsRow
      title={
        provider.driver === "codex"
          ? gt`ChatGPT needs Codex CLI`
          : gt`Install ${{ name: tool.name }} before signing in`
      }
      description={gt`Stratacode couldn't find ${{ name: tool.name }} on ${{ device: environmentLabel }}. Account sign-in is available once it’s detected.`}
      status={
        <div className="space-y-1 text-xs text-muted-foreground">
          <p>
            {managed
              ? gt`Use the install button here, or install it yourself and check again.`
              : gt`Follow the installation guide on that device. If already installed, check the executable path and restart Stratacode on that device.`}
          </p>
          {provider.driver === "claudeAgent" ? (
            <p>
              <T>
                On Windows, Git for Windows is optional for sign-in and provides Git Bash for Bash
                hooks.
              </T>
            </p>
          ) : null}
          <p role="status">
            {state === "checking"
              ? gt`Checking installation…`
              : state === "failed"
                ? gt`Couldn’t reach the provider. Check the device connection and retry.`
                : state === "checked"
                  ? gt`Still not detected. Restart Stratacode on the device after installing, then check again.`
                  : null}
          </p>
        </div>
      }
      control={
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            render={<a href={tool.url} target="_blank" rel="noreferrer" />}
          >
            <ExternalLinkIcon />
            <T>Installation guide</T>
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || state === "checking"}
            onClick={() => void check()}
          >
            <RefreshCwIcon className={state === "checking" ? "animate-spin" : ""} />
            <T>Check again</T>
          </Button>
        </div>
      }
    />
  );
}
