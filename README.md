# Smart Financial Contracts

Reference implementations and reusable infrastructure for smart financial products.
This project continues the history of `finmath-smart-derivative-contract` and brings
together the Smart Product Framework, smart derivative contracts, and valuation tools.
All Solidity packages live under [`solidity/`](solidity/README.md), with separate
compiler and dependency configurations for each package.

## Components

| Component | Location | Build |
| --- | --- | --- |
| Smart Product Framework and demo implementations | [`solidity/smart-product-framework/`](solidity/smart-product-framework/README.md) | `cd solidity/smart-product-framework && npm ci && npm test` |
| Fixed-rate bond with local demo adapters | [`solidity/smart-product-framework/products/fixed-rate-bond/`](solidity/smart-product-framework/products/fixed-rate-bond/README.md) | Included in the framework tests |
| Original ERC-8100 bond and interest-rate-swap demos | [`solidity/legacy/smart-product-framework/`](solidity/legacy/smart-product-framework/README.md) | `cd solidity/legacy/smart-product-framework && npm ci && forge test` |
| FX Spot Trade demo | [`solidity/erc-8100-examples/fx-spot-trade/`](solidity/erc-8100-examples/fx-spot-trade/README.md) | `cd solidity/erc-8100-examples/fx-spot-trade && npm ci && forge test` |
| Java valuation oracle, derivative models, XML schemas and demos | [`src/`](src/), [`pom.xml`](pom.xml) | Java 17: `mvn clean verify` |
| Derivative service frontend | [`frontend/`](frontend/) | `cd frontend && npm ci && npm run build` |
| ERC-6123 interfaces and reference implementations | [`solidity/ercs/erc-6123/`](solidity/ercs/erc-6123/README.md) | `cd solidity/ercs/erc-6123 && npm ci && npm test` |
| ERC-7573, ERC-8087 and ERC-8100 reference contracts | [ERC index and compatibility notes](solidity/ercs/README.md) | Reference material |
| Standalone ERC-8100 rendering examples | [Example guide](solidity/erc-8100-examples/README.md) | `cd solidity/erc-8100-examples/standalone && npm ci && npm run build` (solc 0.8.30) |
| Legacy SDC, DvP and smart bond prototypes | [`solidity/legacy/smart-derivative-contract/`](solidity/legacy/smart-derivative-contract/README.md) | `cd solidity/legacy/smart-derivative-contract && npm ci --ignore-scripts && npm test` (Node.js 16) |
| Original framework, FX swap and earlier ERC-7573 snapshot | [Legacy guide](solidity/legacy/README.md) | Separate historical builds and references |
| Existing project documentation | [`src/site/markdown/`](src/site/markdown/index.md) | `mvn site` |

The [Smart Product Framework npm package](solidity/smart-product-framework/README.md)
uses ERC-6123 and ERC-8100. The local settlement integrations also use
[ERC-7573](solidity/smart-product-framework/DEVELOPMENT.md#source-dependencies).
The reference snapshots in `solidity/ercs/` have independent builds.
The framework does not change the existing Maven
project, Java package names, service endpoints, frontend paths or published Maven
coordinates (`net.finmath:finmath-smart-derivative-contract`). Existing Docker image
names and the [published documentation](https://www.finmath.net/smart-financial-contracts/)
remain separate from the GitHub repository name.

## Smart Product Framework

The Smart Product Framework and its demo implementations were originally
distributed through the ERC-8100 repository (`representable-contract-state`).
The framework provides shared product definitions, a participant registry,
participant programs with optional offering indications and form schemas,
XML-representable product state and settlement helpers. See the [development guide](solidity/smart-product-framework/DEVELOPMENT.md) and
[migration record](docs/migration/smart-financial-contracts.md) for repository layout,
compatibility and validation.

The [original ERC-8100 product demos](solidity/legacy/smart-product-framework/README.md)
provide runnable bond and interest-rate-swap examples with their original framework.

The maintained [fixed-rate bond example](solidity/smart-product-framework/products/fixed-rate-bond/README.md)
uses an existing ERC-20 asset and a local cash-settlement adapter. The bond
calculates the coupon due and `FixedRateBondCouponSettlement` tracks its payment.
The tests run agreement, asset delivery, coupons
and redemption with real transfers between participant wallets on an isolated chain.

For secondary-market trades, see the [design note](doc/secondary-market-dvp/coupon-bearing-asset.tex)
and [sequence diagram](doc/secondary-market-dvp/coupon-bearing-asset.puml) on settling a bond sale while a coupon payment is pending.

Programs can also issue a reusable [bilateral FX spot product](solidity/smart-product-framework/products/fx-spot-trade/README.md).
Either participant can initiate an exchange. The [standalone FX demo](solidity/erc-8100-examples/fx-spot-trade/README.md) includes
ERC-20 settlement contracts, a factory, local tests and an ERC-8100 lifecycle
walkthrough. The [earlier atomic swap](solidity/legacy/fx-atomic-swap/) retains its original interface.

The general ERC-8100 renderer remains available from
[Representable Contract State](https://gitlab.com/finmath/representable-contract-state).
The new package contains the Solidity interfaces and resources needed by the
framework; it does not replace the renderer service.

## Valuation service

Use patched Java 17 (Temurin 17.0.21.1+2 or equivalent) and Maven; run `mvn spring-boot:run`.
Update host JVMs and restart services; rebuild and redeploy containers to apply the fix.
Until patched, retain `-XX:-UseBASE64Intrinsics` in JVM startup options.
See the [valuation service documentation](src/site/markdown/valuationservice.md) and
[Docker instructions](src/site/markdown/dockerbuild.md) for configuration and usage.

## History and licensing

The original derivative repository history remains intact. The framework retains
98 commits from its original ERC-8100 development, including the framework branch,
by Christian Fries (`cfries`) and Raphael Prandtl (`RKP1101`). Later framework
updates and the repository migration are consolidated into one integration
commit. The merged history remains available across the package moves.

See [LICENSE.txt](LICENSE.txt) and the [framework's license summary](solidity/smart-product-framework/README.md#licenses)
for the Apache 2.0 terms, MIT and CC0 exceptions, and attribution notices.
Other components retain their individual licenses.
