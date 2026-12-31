// Assemble the Windows x64 desktop from built sources and the matching release's runtime dependencies.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeModule from "node:module";
import * as NodeCrypto from "node:crypto";

const [kit, work, source = NodePath.join(process.env.LOCALAPPDATA, "Programs/t3code/resources")] =
  process.argv.slice(2);
if (!kit || !work) throw Error("Pass the toolkit and a new empty staging path");
const requireKit = NodeModule.createRequire(NodePath.resolve(kit, "package.json"));
const asar = requireKit("@electron/asar");
const { rcedit } = requireKit("rcedit");
const version = process.env.APP_VERSION || "0.5.16";
// The optional Cursor SDK is installed by its users, outside public distributions.
const publicBuild = process.env.STRATACODE_PUBLIC_BUILD === "1";
const includeRuntime = (file) => !publicBuild || !file.split(NodePath.sep).includes("@cursor");
const root = NodePath.join(import.meta.dirname, "..");
const electron = NodePath.join(root, "apps/desktop/node_modules/electron/dist");
const icon = NodePath.join(root, "apps/web/public/favicon.ico");
const output = NodePath.resolve(work, "Stratacode");
const resources = NodePath.join(output, "resources");
// A previous public build contains the same pinned dependencies without the optional SDK.
const usePublicBase = publicBuild && process.env.STRATACODE_PUBLIC_BASE === "0.5.12";
const hashes = usePublicBase
  ? {
      app: "DCB1130CB611B6D77BCD0226E43D919868980296EE5FD3237D595885FD206107",
      server: "67B4A019BF1A6C76D84809B0F5BB07DCE8959F9362315A44DEE6A43FE04376CA",
    }
  : {
      app: "B5C3DB6EAD2C3F00899D4800BF0EB403747B8FD26005C1985045379ABC18AA60",
      server: "77FD35A174E380B1E7EAF5942CACEE935F0BCB6D7F67991C1CD1A7F6DA9884A0",
    };
function copy(from, to, filter = () => true) {
  NodeFS.cpSync(from, to, {
    recursive: true,
    force: false,
    errorOnExist: true,
    filter: (f) => {
      if (NodeFS.lstatSync(f).isSymbolicLink()) throw Error("Unexpected link " + f);
      return !f.endsWith(".map") && filter(f);
    },
  });
}
NodeFS.mkdirSync(work);
copy(
  NodeFS.realpathSync(electron),
  output,
  (f) => !["default_app.asar", "electron.exe"].includes(NodePath.basename(f)),
);
// Existing Windows shortcuts reference this standalone icon across upgrades.
// Existing Windows updaters check the previous top-level filenames before swapping.
copy(icon, NodePath.join(output, "Stratacode-Contour-036.ico"));
// v0.5.12 checks every existing top-level directory and skips empty ZIP entries.
for (const folder of [
  "NVIDIA Corporation/umdlogs",
  "%PROGRAMDATA%/NVIDIA Corporation/NVIDIA App/UXD",
]) {
  const dir = NodePath.join(output, folder);
  NodeFS.mkdirSync(dir, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(dir, "Stratacode-Update.txt"),
    "Windows graphics drivers can create logs here. Stratacode reserves this directory for compatibility with older updaters.\r\n",
  );
}
copy(
  NodePath.join(root, "apps/server/brave-extension"),
  NodePath.join(resources, "brave-extension"),
);
const iconId = NodeCrypto.createHash("sha256")
  .update(NodeFS.readFileSync(icon))
  .digest("hex")
  .slice(0, 16);
copy(icon, NodePath.join(resources, "Stratacode-" + iconId + ".ico"));
const exe = NodePath.join(output, "Stratacode.exe");
NodeFS.copyFileSync(NodePath.join(electron, "electron.exe"), exe);
await rcedit(exe, {
  icon,
  "product-version": version,
  "file-version": version,
  "version-string": {
    ProductName: "Stratacode",
    FileDescription: "Stratacode",
    CompanyName: "Rique",
    OriginalFilename: "Stratacode.exe",
    InternalName: "Stratacode",
  },
});
for (const [name, hash] of Object.entries(hashes)) {
  const archive = NodePath.join(source, name + ".asar");
  const digest = NodeCrypto.createHash("sha256");
  for await (const data of NodeFS.createReadStream(archive)) digest.update(data);
  if (digest.digest("hex").toUpperCase() !== hash)
    throw Error("Runtime mismatch. Check the selected Windows x64 base package.");
  const dir = NodePath.resolve(work, name);
  for (const entry of asar.listPackage(archive)) {
    const rel = entry.slice(1);
    if (!rel.startsWith("node_modules" + NodePath.sep) || !includeRuntime(rel)) continue;
    const file = NodePath.resolve(dir, rel);
    const stat = asar.statFile(archive, rel);
    if (stat.link || !file.startsWith(dir + NodePath.sep)) throw Error("Invalid dependency path");
    if (stat.files) continue;
    NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
    NodeFS.writeFileSync(file, asar.extractFile(archive, rel));
  }
  const manifest = JSON.parse(asar.extractFile(archive, "package.json"));
  const pkg = {
    name: name === "app" ? "stratacode" : "stratacode-server",
    version,
    private: true,
    buildVersion: version,
    license: "MIT",
    author: "Rique",
    dependencies: manifest.dependencies,
    main: manifest.main,
  };
  NodeFS.writeFileSync(NodePath.join(dir, "package.json"), JSON.stringify(pkg, null, 2));
  if (name === "app") {
    copy(
      NodePath.join(root, "apps/desktop/dist-electron"),
      NodePath.join(dir, "apps/desktop/dist-electron"),
    );
    copy(icon, NodePath.join(dir, "apps/desktop/prod-resources/icon.ico"));
    copy(
      NodePath.join(root, "apps/web/public/icon-512x512.png"),
      NodePath.join(dir, "apps/desktop/prod-resources/icon.png"),
    );
  } else {
    const dist = NodePath.join(dir, "apps/server/dist");
    copy(NodePath.join(root, "apps/server/dist"), dist, (f) => NodePath.basename(f) !== "client");
    copy(NodePath.join(root, "apps/web/dist"), NodePath.join(dist, "client"));
  }
  await asar.createPackageWithOptions(dir, NodePath.join(resources, name + ".asar"), {
    unpack: "*.{node,dll,exe}",
  });
}
for (const part of usePublicBase ? ["resource-monitor"] : ["resource-monitor", "node_modules"])
  copy(NodePath.join(source, part), NodePath.join(resources, part), includeRuntime);
if (publicBuild)
  copy(
    NodePath.join(root, "apps/web/dist/third-party-licenses.json"),
    NodePath.join(output, "third-party-licenses.json"),
  );
copy(NodePath.join(root, "LICENSE"), NodePath.join(output, "LICENSE-base.txt"));
copy(NodePath.join(root, "TRADEMARK.md"), NodePath.join(output, "TRADEMARK.md"));
NodeFS.writeFileSync(
  NodePath.join(output, "NOTICE.txt"),
  "Stratacode is an unofficial fork based on the T3 Code source code (0.1.17). It is independent of and is not endorsed or maintained by T3 Tools, Inc.\nSee LICENSE-base.txt and TRADEMARK.md.\n",
);
// Use the desktop executable as the Node host, independent of the user's PATH.
const runtime = NodePath.join(kit, "../openrouter-runtime");
const agent = "@earendil-works/pi-coding-agent";
const manifest = JSON.parse(
  NodeFS.readFileSync(NodePath.join(runtime, "node_modules", agent, "package.json"), "utf8"),
);
if (manifest.version !== "1.11.0")
  throw Error("Install the pinned OpenRouter runtime beside the desktop kit.");
copy(NodePath.join(runtime, "node_modules"), NodePath.join(resources, "openrouter/node_modules"));
NodeFS.writeFileSync(
  NodePath.join(resources, "openrouter/pi.cmd"),
  '@echo off\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\n"%~dp0..\\..\\Stratacode.exe" "%~dp0node_modules\\@earendil-works\\pi-coding-agent\\dist\\bundle\\cli.js" %*\r\n',
);
console.log("Packaged", version, exe);
