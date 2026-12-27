import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import project from "../package.json" with { type: "json" };
import { testPackage } from "./test-package.mjs";

// Keep the Hardhat workspace private. Only these fields and Solidity dependencies go to npm.
const { name, version, description, author, license, homepage, repository, keywords, bugs, publishConfig } = project;
const dependencies = ["@finmath.net/representable-contract-state", "@finmath.net/sdc", "@openzeppelin/contracts", "solady"];
const manifest = {
    name, version, description, author, license, homepage, repository, keywords, bugs, publishConfig,
    dependencies: Object.fromEntries(dependencies.map(key => [key, project.dependencies[key]]))
};

const base = {
    erc8100: ["IRepresentableState", "ITextResource", "TextResource"],
    participantRegistry: ["IParticipantRegistry", "ParticipantRegistry"],
    productDefinitionRegistry: ["IProductDefinitionRegistry", "ProductDefinitionRegistry"],
    productFactories: ["AbstractProductFactory", "IBilateralProductFactory", "IProductFactory", "IProductSchemas", "ProductDeploymentTypes"],
    productIndications: ["AbstractProductIndication", "IProductIndication"],
    products: ["AbstractProduct", "IProduct", "ProductLib"],
    trading: ["IProductOffering", "TradeableProductProgram"]
};

const temp = mkdtempSync(join(tmpdir(), "spf-pack-"));
const stage = join(temp, "package");

function copy(source, destination = source) {
    const target = join(stage, destination);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
}

try {
    copy("npm/README.md", "README.md");
    copy("npm/MIT.txt", "MIT.txt");
    copy("../ercs/CC0.md", "CC0.md");
    copy("LICENSE.txt");
    copy("NOTICE");
    copy("resources/smart-financial-product-envelope-v2.xsd");
    copy("resources/deployment/parameter-glossary.xml");
    copy("examples/PaymentNotice.sol");

    for (const [directory, contracts] of Object.entries(base)) {
        for (const contract of contracts) copy(`base/${directory}/${contract}.sol`);
    }
    copy("base/products/CouponMath.sol", "modules/fixed-income/CouponMath.sol");
    for (const contract of ["IActiveQuotes", "IQuoteVersion"]) {
        copy(`base/productIndications/${contract}.sol`, `modules/fixed-income/${contract}.sol`);
    }
    for (const contract of ["FxSpotTrade", "FxSpotTradeXml", "ERC20PvPSettlementRouter"]) {
        copy(`products/fx-spot-trade/${contract}.sol`, `modules/fx/${contract}.sol`);
    }

    writeFileSync(join(stage, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
    const [packed] = JSON.parse(execFileSync(process.execPath, [
        process.env.npm_execpath, "pack", "--ignore-scripts", "--json", "--pack-destination", temp
    ], { cwd: stage, encoding: "utf8" }));
    const archive = join(temp, packed.filename);
    if (process.argv.includes("--test")) testPackage(archive, manifest);

    mkdirSync("dist", { recursive: true });
    copyFileSync(archive, join("dist", packed.filename));
    console.log(`dist/${packed.filename} (${packed.files.length} files)\n${packed.integrity}`);
} finally {
    rmSync(temp, { recursive: true, force: true });
}
