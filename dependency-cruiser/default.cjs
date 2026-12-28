const { existsSync } = require("node:fs");

// Applies to projects without a configuration of their own. Imports of types alone are left out.
module.exports = {
  forbidden: [{ name: "no-circular", severity: "error", from: {}, to: { circular: true } }],
  options: {
    doNotFollow: { path: "node_modules" },
    ...(existsSync("tsconfig.json") && { tsConfig: { fileName: "tsconfig.json" } }),
  },
};
