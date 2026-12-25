# ERC-8100 examples

| Example | What it demonstrates |
| --- | --- |
| [MinimalInstrument](standalone/MinimalInstrument.sol), [TestContract](standalone/TestContract.sol), [ArrayStructBindingsTest](standalone/ArrayStructBindingsTest.sol) | XML templates and bindings, including arrays and structs |
| [InterestRateSwapSettleToMarket](standalone/InterestRateSwapSettleToMarket.sol) | Swap state in an FpML-style document |
| [BondDataTaxonomyDemo](standalone/BondDataTaxonomyDemo.sol), [XInclude](standalone/BondDataTaxonomyDemoXInclude.sol), [Web3Include](standalone/Web3Include/) | ICMA bond data and external resources |
| [fx-spot-trade](fx-spot-trade/README.md) | Reusable bilateral FX, ERC-20 settlement and the Java renderer walkthrough |
| [legacy-smart-product-framework](../legacy/smart-product-framework/README.md) | Original SimpleBond and InterestRateSwap with their own registry, factories and resource contracts |
| [legacy-fx-atomic-swap](../legacy/fx-atomic-swap/) | Earlier FX lifecycle and its original [sequence diagram](../legacy/fx-atomic-swap/FxAtomicSwapSequence.puml) and trade interface |

The FX demo imports the [reusable FX implementation](../smart-product-framework/products/fx-spot-trade/)
from the framework. The two legacy projects can be built
independently. See [build commands](../README.md#build-and-test).

## Compile the standalone templates

Use Node.js 22 and native `solc` 0.8.30 on your path. From the repository root, run

```sh
cd solidity/erc-8100-examples/standalone
npm ci
npm run build
```

The [build](standalone/package.json) compiles the templates and the published
`TextResource` implementation from `@finmath.net/representable-contract-state@0.4.0`.
It writes bytecode to `out/` using the optimizer, via IR and the Paris EVM target.

The standalone templates and the legacy atomic swap come from
`representable-contract-state` revision `440bdb49` under
`representable-contract-state-web/src/main/solidity/examples`.
All 20 Solidity files in the legacy framework demo match their counterparts
in that revision byte for byte. Four templates also appear in the [ERCs snapshot](../ercs/README.md).
The standalone templates import the shared interfaces directly from npm.
See the [license](standalone/LICENSE)
and [notice](standalone/NOTICE).
