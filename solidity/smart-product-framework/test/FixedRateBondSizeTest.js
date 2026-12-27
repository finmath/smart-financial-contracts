import hre from "hardhat";
import { expect } from "chai";

describe("Fixed-rate bond deployment sizes", function () {
    const limit = 24_576; // EIP-170 applies to runtime code, including embedded creation code.
    for (const name of ["FixedRateBond", "FixedRateBondFactory", "FixedRateBondCreator", "FixedRateBondSchemas"]) {
        it(`keeps ${name} within the EIP-170 limit`, async function () {
            const { deployedBytecode } = await hre.artifacts.readArtifact(name);
            // Unresolved library placeholders have the same width as the linked addresses.
            const bytes = (deployedBytecode.length - 2) / 2;
            expect(bytes).to.be.within(1, limit);
        });
    }
});
