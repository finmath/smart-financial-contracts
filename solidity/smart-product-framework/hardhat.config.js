import { defineConfig } from "hardhat/config";
import hardhatToolboxMochaEthers from "@nomicfoundation/hardhat-toolbox-mocha-ethers";

const libraryCompiler = {
  version: "0.8.26",
  settings: { evmVersion: "shanghai", optimizer: { enabled: true, runs: 200 } }
};

// Tests run on an isolated chain with normal deployment-size limits.
export default defineConfig({
  plugins: [hardhatToolboxMochaEthers],
  paths: { sources: { solidity: ["base", "modules", "examples", "products", "integrations", "mocks"] } },
  defaultNetwork: "default",
  networks: {
    default: { type: "edr-simulated", chainType: "l1", allowUnlimitedContractSize: false }
  },
  solidity: {
    // Keep the ERC-8100 interface artifacts available to deployment tools and tests.
    npmFilesToBuild: [
      "@finmath.net/representable-contract-state/contracts/IRepresentableState.sol",
      "@finmath.net/representable-contract-state/contracts/ITextResource.sol"
    ],
    compilers: ["0.8.24", "0.8.26"].map(version => ({
      version, settings: { optimizer: { enabled: true, runs: 200 } }
    })),
    overrides: {
      "base/products/ProductLib.sol": libraryCompiler,
      "products/fixed-rate-bond/FixedRateBondSpec.sol": libraryCompiler,
      "products/fixed-rate-bond/FixedRateBondCouponSettlement.sol": libraryCompiler,
      ...Object.fromEntries(["FixedRateBond", "FixedRateBondFactory", "FixedRateBondCreator", "FixedRateBondSchemas"].map(name => [
        `products/fixed-rate-bond/${name}.sol`,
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
