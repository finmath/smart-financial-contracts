import { defineConfig } from "hardhat/config";
import hardhatToolboxMochaEthers from "@nomicfoundation/hardhat-toolbox-mocha-ethers";

const libraryCompiler = {
  version: "0.8.26",
  settings: { evmVersion: "shanghai", optimizer: { enabled: true, runs: 200 } }
};

// Tests run on an isolated chain with normal deployment-size limits.
export default defineConfig({
  plugins: [hardhatToolboxMochaEthers],
  defaultNetwork: "default",
  networks: {
    default: { type: "edr-simulated", chainType: "l1", allowUnlimitedContractSize: false }
  },
  solidity: {
    compilers: ["0.8.24", "0.8.26"].map(version => ({
      version, settings: { optimizer: { enabled: true, runs: 200 } }
    })),
    overrides: {
      "contracts/smartProductFramework/products/ProductLib.sol": libraryCompiler,
      "contracts/examples/fixedRateBond/FixedRateBondSpec.sol": libraryCompiler,
      "contracts/examples/fixedRateBond/FixedRateBondCouponSettlement.sol": libraryCompiler,
      ...Object.fromEntries(["FixedRateBond", "FixedRateBondFactory", "FixedRateBondCreator", "FixedRateBondSchemas"].map(name => [
        `contracts/examples/fixedRateBond/${name}.sol`,
        {
          version: "0.8.26",
          settings: {
            evmVersion: "shanghai", viaIR: true,
            metadata: { bytecodeHash: "none" },
            optimizer: { enabled: true, runs: 1 }
          }
        }
      ]))
    }
  },
  test: { mocha: { timeout: 120000 } }
});
