// Keep every trigger and description. Pi's read tool loads the actual skill on demand.
// Unrecognized markup and custom locations must remain usable without guessing paths.
export const PI_SKILL_INDEX_SOURCE = String.raw`
function compactPiSkills(section) {
  if (typeof section !== "string" || section.length < 2048) return section;
  const start = section.indexOf("<available_skills>");
  const end = section.indexOf("</available_skills>");
  if (start < 0 || end <= start) return section;
  const body = section.slice(start + "<available_skills>".length, end);
  const entries = [];
  const remainder = body.replace(/<skill>\s*<name>([^<>\r\n]+)<\/name>\s*<description>([^<>]+)<\/description>\s*<location>([^<>\r\n]+)<\/location>\s*<\/skill>/g,
    (_, name, description, location) => {
      const slash = location.includes("\\") ? "\\" : "/";
      const tail = name + slash + "SKILL.md";
      const root = location.endsWith(slash + tail) && /^[a-zA-Z0-9._-]+$/.test(name)
        ? location.slice(0, -tail.length) : null;
      entries.push({ name, description, location, root, slash });
      return "";
    });
  if (remainder.trim() || !entries.length) return section;
  const lines = [];
  let previous;
  for (const entry of entries) {
    if (entry.root && previous !== entry.root) {
      lines.push("For each name below, read " + entry.root + "{name}" + entry.slash + "SKILL.md when its description matches:");
    }
    previous = entry.root;
    lines.push(entry.name + (entry.root ? "" : " [" + entry.location + "]") + ": " + entry.description);
  }
  const index = "\n" + lines.join("\n") + "\n";
  return index.length < body.length
    ? section.slice(0, start + "<available_skills>".length) + index + section.slice(end)
    : section;
}
`;
