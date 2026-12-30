export const browserAccess = { origins: ["http://*/*", "https://*/*"] };

export function site(url) {
  if (!URL.canParse(url)) return null;
  const address = new URL(url);
  if (
    address.username ||
    address.password ||
    address.hostname === "chromewebstore.google.com" ||
    (address.hostname === "chrome.google.com" && address.pathname.startsWith("/webstore"))
  )
    return null;
  return ["https:", "http:"].includes(address.protocol) ? address.origin : null;
}

export function grants(state) {
  return Object.entries(state)
    .filter(([key]) => key.startsWith("share:"))
    .map(([, grant]) => grant);
}
