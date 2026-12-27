# Smart Financial Contracts: layout and compatibility

## Repository and documentation URLs

The repository is `finmath/smart-financial-contracts`. The former GitHub URL
redirects to it. Documentation is published at
`https://www.finmath.net/smart-financial-contracts/`; existing documentation URLs
are preserved with browser redirects and unchanged static assets on finmath.net.

## Components

- `solidity/smart-product-framework/base/` contains the core framework and ERC-8100
  resources. Its sibling `modules/` contains the reusable fixed-income and FX contracts.
  The settlement helpers live in `integrations/dvp/` and the tests in `test/`.
- `solidity/smart-product-framework/products/fixed-rate-bond/` adds the maintained bond, its library
  and factory with an existing ERC-20 asset and a local payment adapter. It exercises
  delivery, coupon payments and redemption between participant wallets. Its guide
  describes operator trust and the single-attempt coupon limit.
- `solidity/smart-product-framework/products/fx-spot-trade/` contains the FX product,
  factory and XML templates. Hardhat artifacts follow the source layout under
  `artifacts/`, including `base/`, `modules/`, `products/`, `examples/`, `integrations/` and `mocks/`.
- [Standalone ERC-8100 examples](../../solidity/erc-8100-examples/README.md) include
  rendering templates and the original atomic swap.
- `solidity/legacy/smart-product-framework/` runs the original bond and interest-rate-swap
  demos with their original framework and isolated dependencies.
- `solidity/erc-8100-examples/fx-spot-trade/` contains the standalone FX demo and walkthrough.
- `solidity/legacy/` contains the older prototypes, historical source material and original examples.
- `solidity/legacy/smart-derivative-contract/` preserves the original SDC ABI and
  the shared Hardhat 2 build for SDC, DvP and smart bond prototypes.
- `solidity/ercs/` contains [versioned ERC references and compatibility notes](../../solidity/ercs/README.md).
- The root Maven project, Java packages and frontend retain their paths and
  published artifact identities.
- The general ERC-8100 renderer remains a separate project and dependency. The demo
  copies in `representable-contract-state` have not been removed.

The Maven coordinates remain `net.finmath:finmath-smart-derivative-contract`.
Existing Docker image names and service endpoints are unchanged. Legacy snapshot
publishing is manual until its repository configuration is updated.

## Development history

The original derivative history remains unchanged. The migration retains 98
commits from the original ERC-8100 framework development, including the framework
branch, by Christian Fries (`cfries`) and Raphael Prandtl (`RKP1101`). Those commits
retain their contents, messages, author dates and relationships, with canonical
contributor identities. Later integration changes are consolidated into one commit.
The merged history remains unchanged by the subsequent package moves.

The [npm package](../../solidity/smart-product-framework/README.md#licenses)
uses Apache 2.0 for the framework core, fixed-income module and example.
The package preserves the MIT and CC0 exceptions, the original MIT notice
and the [Representable Contract State attribution](../../solidity/smart-product-framework/licenses/NOTICE).

## Imports and build paths after consolidation

The FX example uses a local npm link and Foundry remappings to import the trade
and router from `@finmath.net/smart-product-framework/modules/fx/`. The XML and
XSLT sources remain with the reference product. Run
`python3 scripts/generate-xml-template.py` from `products/fx-spot-trade/` to
regenerate `modules/fx/FxSpotTradeXml.sol`.

Update local imports of `CouponMath`, `IActiveQuotes` and `IQuoteVersion` to
`modules/fixed-income/`. The FX terms and resource publication helpers moved
to `deployment/`. The shared glossary remains in `resources/deployment/`.

The FX trade and demonstration token import `IXMLRepresentableState` from
`@finmath.net/representable-contract-state/contracts/IRepresentableState.sol`.
Run `npm ci` in the FX demo before using Forge. Hardhat builds both ERC-8100
interface files from npm. The fully qualified artifact name for the XML
interface is now `@finmath.net/representable-contract-state/contracts/IRepresentableState.sol:IXMLRepresentableState`.
Regenerate artifacts and any path-based library links after moving a checkout.
Existing deployments keep their original bytecode.

The SDC build and the legacy Hardhat prototypes share one lockfile and compiler
configuration. Preserve the directory links described in the
[SDC guide](../../solidity/legacy/smart-derivative-contract/README.md). The
[legacy guide](../../solidity/legacy/README.md) lists the separate Foundry builds
and the retained historical resources.

## Moving Solidity sources to another project

Use the [npm package](../../solidity/smart-product-framework/README.md) for
custom products and factories. It depends on ERC-6123, ERC-8100, OpenZeppelin
and Solady. The [local integrations](../../solidity/smart-product-framework/DEVELOPMENT.md#source-dependencies)
also use ERC-7573. If you copy the reference products, preserve their relative
paths to `base/` and `modules/` or update the imports to use the npm package.

Check older callers in the receiving project before replacing their SDC
dependency. For example, contracts implementing the 0.8.0 trade signatures can
keep that version through an npm alias. In the receiving package directory, run

```sh
npm install --save-exact '@finmath.net/sdc-legacy@npm:@finmath.net/sdc@0.8.0'
```

Change only those older imports to `@finmath.net/sdc-legacy/contracts/...`.
When copying sources that use all three ERC packages, install them with

```sh
npm install --save-prod --save-exact @finmath.net/sdc@0.10.0 @finmath.net/dvp@0.10.0 \
  @finmath.net/representable-contract-state@0.5.1
```

Regenerate event decoders for the indexed ERC-7573 events and retain the old
ABI for existing deployments.

## Publishing the framework

Run `npm pack` in `solidity/smart-product-framework/`. Its
[manifest](../../solidity/smart-product-framework/package.json) lists the five
public directories. The [release checks](../../solidity/smart-product-framework/DEVELOPMENT.md#packaging-and-publishing)
install the reviewed archive in a clean consumer and compile all its contracts.
The reference products and deployment integrations stay in the repository.

## Build and validation

Use Java 17 for the root Maven project, Node.js 22.13 or newer for the framework
and frontend, Node.js 16 for the legacy Solidity package, Foundry 1.5.0 for
the FX demo and native solc 0.8.30 for the standalone templates.

```sh
mvn clean verify
(cd solidity/smart-product-framework && npm ci && npm test && npm run test:package)
(cd solidity/legacy/smart-product-framework && npm ci && forge test)
(cd solidity/erc-8100-examples/fx-spot-trade && npm ci && forge test)
(cd solidity/erc-8100-examples/standalone && npm ci && npm run build)
(cd frontend && npm ci && npm run build)
(cd solidity/legacy/smart-derivative-contract && npm ci --ignore-scripts && npm test)
```

## Historical validation at the original integration revision

- Core framework and local fixed-rate bond example: 36 Solidity files compiled and
  74 tests passed with normal deployment-size limits enabled. All generated contracts
  fit runtime and initcode limits; the bond factory runtime is 20,181 bytes.
- Original product demos: 11 factory, registry, representation and lifecycle tests
  passed in their isolated Foundry project.
- FX Spot Trade: 26 Foundry tests passed, including fuzz coverage.
- Java: 86 tests, no failures or errors, four existing skips.
- Legacy Solidity: 19 files compiled and all five active tests passed.
- Frontend: production build and three ChromeHeadless compatibility tests passed
  in `Europe/Berlin`, including saved counterparties and date round trips.
- Docker: executable JAR packaging verified; a Docker daemon was unavailable for
  an image build or container execution.
