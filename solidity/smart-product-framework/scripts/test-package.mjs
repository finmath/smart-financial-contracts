import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import manifest from "../package.json" with { type: "json" };

// CI tests a fresh npm pack. A release can supply the archive selected for publication.
function testPackage(archive) {
    const cwd = mkdtempSync(join(tmpdir(), "spf-consumer-"));
    try {
        const [packed] = JSON.parse(execFileSync(process.execPath, [
            process.env.npm_execpath, "pack", "--json", "--pack-destination", cwd
        ], { encoding: "utf8" }));
        const fresh = join(cwd, packed.filename);
        if (archive) {
            assert.ok(readFileSync(archive).equals(readFileSync(fresh)), "Archive differs from the current npm pack");
        }

        const paths = packed.files.map(file => file.path);
        const entries = new Set(paths.map(path => path.includes("/") ? path.split("/")[0] + "/" : path));
        assert.deepEqual(entries, new Set([...manifest.files, "package.json", "README.md", "LICENSE.txt"]));
        for (const path of paths) {
            assert.ok(!path.split("/").some(part => part.startsWith(".")), `Unexpected hidden file: ${path}`);
        }
        console.log(`Testing ${packed.id} (${paths.length} files)\n${packed.integrity}`);

        const { name } = manifest;
        const { version: hardhat } = JSON.parse(readFileSync("node_modules/hardhat/package.json", "utf8"));
        const npm = (...args) => execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd, stdio: "inherit" });
        mkdirSync(join(cwd, "test"), { recursive: true });
        writeFileSync(join(cwd, "package.json"), JSON.stringify({
            name: "spf-consumer", private: true, type: "module",
            dependencies: { [name]: pathToFileURL(archive ?? fresh).href },
            devDependencies: { hardhat },
            scripts: { test: "hardhat test" }
        }));
        npm("install", "--ignore-scripts", "--prefer-offline", "--no-audit", "--no-fund");

        const installed = join(cwd, "node_modules", name);
        assert.deepEqual(JSON.parse(readFileSync(join(installed, "package.json"), "utf8")), manifest);
        for (const path of ["LICENSE.txt", "licenses/NOTICE", "licenses/MIT.txt", "licenses/CC0.md"]) {
            assert.deepEqual(readFileSync(join(installed, path)), readFileSync(path), `Changed license file: ${path}`);
        }
        const notice = readFileSync(join(installed, "licenses/NOTICE"), "utf8");
        for (const credit of ["Smart Product Framework", ...manifest.author.split(", ")]) {
            assert.ok(notice.includes(credit), `Missing attribution in licenses/NOTICE: ${credit}`);
        }

        const npmFilesToBuild = paths.filter(path => path.endsWith(".sol")).map(path => `${name}/${path}`);
        const tests = readFileSync("test/CouponMath.t.sol", "utf8")
            .replace("../modules/fixed-income/CouponMath.sol", `${name}/modules/fixed-income/CouponMath.sol`);
        writeFileSync(join(cwd, "test/CouponMath.t.sol"), tests);

        for (const version of ["0.8.24", "0.8.26"]) {
            const solidity = { version, settings: { optimizer: { enabled: true, runs: 200 } }, npmFilesToBuild };
            writeFileSync(join(cwd, "hardhat.config.js"), `export default ${JSON.stringify({ solidity })};\n`);
            npm("test");
        }
    } finally {
        rmSync(cwd, { recursive: true, force: true });
    }
}

testPackage(process.argv[2] ? resolve(process.argv[2]) : undefined);
