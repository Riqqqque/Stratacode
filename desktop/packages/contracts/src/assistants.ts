export const assistantSites = [
  {
    id: "dot",
    name: "Dot",
    url: "https://chatgpt.com/dots",
    partition: "persist:stratacode-assistant-dot",
    hosts: ["chatgpt.com", "auth.openai.com", "auth0.openai.com", "accounts.openai.com"],
  },
  {
    id: "duet",
    name: "Claude Duet",
    url: "https://claude.ai/duet",
    partition: "persist:stratacode-assistant-duet",
    hosts: ["claude.ai", "auth.anthropic.com", "console.anthropic.com", "platform.claude.com"],
  },
  {
    id: "grok",
    name: "Grok web",
    url: "https://grok.com/",
    partition: "persist:stratacode-assistant-grok",
    hosts: ["grok.com", "accounts.x.ai", "auth.x.ai", "x.com"],
  },
] as const;
export type AssistantSite = (typeof assistantSites)[number];

const signInHosts = [
  "accounts.google.com",
  "appleid.apple.com",
  "account.apple.com",
  "login.live.com",
  "login.microsoftonline.com",
];
export function isAssistantDestination(site: AssistantSite, value: string) {
  const url = URL.parse(value);
  return (
    !!url &&
    url.protocol === "https:" &&
    !url.port &&
    !url.username &&
    !url.password &&
    (site.hosts.some((host) => url.hostname === host) || signInHosts.includes(url.hostname))
  );
}
