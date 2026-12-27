# Solidity packages

Start with the [framework diagram](smart-product-framework/doc/smart-product-framework.puml)
for issuance and trading, or the [ERC reference index](ercs/README.md) for standard interfaces.

| Directory | Responsibility |
| --- | --- |
| [ercs](ercs/README.md) | ERC-6123, ERC-7573, ERC-8087 and ERC-8100 specifications and reference contracts |
| [erc-8100-examples](erc-8100-examples/README.md) | Standalone XML examples and FX walkthrough |
| [smart-product-framework](smart-product-framework/README.md) | npm package with the framework, reusable modules, XML resources and an example product and factory |
| [smart-product-framework/base](smart-product-framework/base/) | Registries, factories, trading programs, product interfaces and ERC-8100 resources |
| [smart-product-framework/modules](smart-product-framework/modules/) | Coupon calculations, quote interfaces and reusable FX trade and settlement contracts |
| [smart-product-framework/integrations/dvp](smart-product-framework/integrations/dvp/) | Local settlement and decryption helpers |
| [smart-product-framework/products/fixed-rate-bond](smart-product-framework/products/fixed-rate-bond/README.md) | Bond factory, terms, quote curves, issuance, coupons and redemption |
| [smart-product-framework/products/fx-spot-trade](smart-product-framework/products/fx-spot-trade/README.md) | FX factory, program admission and agreement on legal documents |
| [legacy](legacy/README.md) | [Original SDC and ERC-20 settlement](legacy/smart-derivative-contract/README.md), DvP and bond prototypes, historical framework, atomic swap and ERC-7573 snapshot |

## Which FX contract should I use?

- [FxSpotTradeProduct](smart-product-framework/products/fx-spot-trade/FxSpotTradeProduct.sol)
  inherits [AbstractProduct](smart-product-framework/base/products/AbstractProduct.sol)
  and the reusable [FxSpotTrade](smart-product-framework/modules/fx/FxSpotTrade.sol).
  The factory deploys one combined product instance.
- The [standalone demo](erc-8100-examples/fx-spot-trade/README.md) imports the trade and router from the framework without deploying a program.
  Both builds use the same published ERC-6123 and ERC-8100 packages.
- The [ERC-6123 FX reference](ercs/erc-6123/contracts/examples/FxSpotTrade/)
  is a single-use example with direct participant calls. The maintained FX product
  does not import it.

## Build and test

Run from the repository root. Each project owns its compiler settings, dependencies
and build output. The [framework](smart-product-framework/DEVELOPMENT.md) uses one
Hardhat 3 build for the public contracts and both reference products. Only the FX walkthrough needs
the sibling framework directory. The maintained builds use the npm releases
listed in [Source dependencies](smart-product-framework/DEVELOPMENT.md#source-dependencies).

```sh
# Node.js 22.13 or newer
(cd solidity/smart-product-framework && npm ci && npm run build && npm test && npm run test:package)
(cd solidity/ercs/erc-6123 && npm ci && npm test)

# Native solc 0.8.30
(cd solidity/erc-8100-examples/standalone && npm ci && npm run build)

# Foundry
(cd solidity/erc-8100-examples/fx-spot-trade && npm ci && forge test)
(cd solidity/legacy/smart-product-framework && npm ci && forge test)
(cd solidity/legacy/fx-atomic-swap && forge test)

# Node.js 16 for the original SDC, DvP and bond prototypes
(cd solidity/legacy/smart-derivative-contract && npm ci --ignore-scripts && npm test)
```

See [Packaging and publishing](smart-product-framework/DEVELOPMENT.md#packaging-and-publishing)
for the npm release process. See the [example guide](erc-8100-examples/README.md) for the standalone rendering
contracts and the [framework FX walkthrough](smart-product-framework/products/fx-spot-trade/README.md)
for the Java integration test. The Java valuation service and frontend remain at the repository root.
