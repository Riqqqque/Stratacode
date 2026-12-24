// Isolate the desktop and bundled CLI from other distributions on this PC.
process.env.T3CODE_HOME = require("node:path").join(require("node:os").homedir(), ".stratacode");
if (process.platform !== "win32") process.env.T3CODE_DISABLE_AUTO_UPDATE = "true";
process.env.T3CODE_TELEMETRY_ENABLED = "false";
process.env.DO_NOT_TRACK = "1";
require("./compileCache.cjs");
require("./main.cjs");
