import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export function testPackage(archive, manifest) {
    const cwd = mkdtempSync(join(tmpdir(), "spf-consumer-"));
    try {
        const { name } = manifest;
        const { version: hardhat } = JSON.parse(readFileSync("node_modules/hardhat/package.json", "utf8"));
        const npm = (...args) => execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd, stdio: "inherit" });
        mkdirSync(join(cwd, "test"), { recursive: true });
        writeFileSync(join(cwd, "package.json"), JSON.stringify({
            name: "spf-consumer", private: true, type: "module",
            dependencies: { [name]: pathToFileURL(archive).href },
            devDependencies: { hardhat },
            scripts: { test: "hardhat test" }
        }));
        npm("install", "--ignore-scripts", "--prefer-offline", "--no-audit", "--no-fund");

        const installed = join(cwd, "node_modules", name);
        assert.deepEqual(JSON.parse(readFileSync(join(installed, "package.json"), "utf8")), manifest);
        const npmFilesToBuild = ["base", "modules", "examples"].flatMap(directory =>
            readdirSync(join(installed, directory), { recursive: true })
                .filter(path => path.endsWith(".sol"))
                .map(path => `${name}/${directory}/${path.replaceAll("\\", "/")}`)
        );
        const solidity = { version: "0.8.26", settings: { optimizer: { enabled: true, runs: 200 } }, npmFilesToBuild };
        writeFileSync(join(cwd, "hardhat.config.js"), `export default ${JSON.stringify({ solidity })};\n`);

        const tests = readFileSync("test/CouponMath.t.sol", "utf8")
            .replace("../base/products/CouponMath.sol", `${name}/modules/fixed-income/CouponMath.sol`);
        writeFileSync(join(cwd, "test/CouponMath.t.sol"), tests);
        npm("test");
    } finally {
        rmSync(cwd, { recursive: true, force: true });
    }
}
