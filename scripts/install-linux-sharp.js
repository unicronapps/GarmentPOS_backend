// Installs sharp's Linux x64 binaries next to the local (e.g. Windows) ones so
// the Lambda package works. Versions are read from sharp's own package.json.
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const sharpPkg = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, "..", "node_modules", "sharp", "package.json"),
    "utf8"
  )
);

const pkgs = ["@img/sharp-linux-x64", "@img/sharp-libvips-linux-x64"].map(
  (name) => `${name}@${sharpPkg.optionalDependencies[name]}`
);

console.log(`Installing ${pkgs.join(", ")}`);
execSync(`npm install --no-save --force ${pkgs.join(" ")}`, {
  stdio: "inherit",
  cwd: path.join(__dirname, ".."),
});
