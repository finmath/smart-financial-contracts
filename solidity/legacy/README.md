# Legacy contracts and examples

These projects preserve older interfaces and workflows. For current interfaces
see the [ERC index](../ercs/README.md). For new products see the
[Smart Product Framework](../smart-product-framework/README.md).

| Directory | Scope | How to run |
| --- | --- | --- |
| [dvp](dvp/contracts/) | Early asset and payment prototypes with their own locking and decryption interfaces | [Shared Hardhat 2 build and tests](../smart-derivative-contract/README.md#build-and-test) |
| [smart-bond](smart-bond/contracts/SmartBondContract.sol) | Original bond prototype using the SDC interface | Compiled by the same build. Its historical tests are disabled. |
| [fx-atomic-swap](fx-atomic-swap/) | Original FX swap and [sequence diagram](fx-atomic-swap/FxAtomicSwapSequence.puml) | Run `forge test` in the directory |
| [smart-product-framework](smart-product-framework/README.md) | SimpleBond and InterestRateSwap with their original registry, factories and XML templates | Run `npm ci` and `forge test` in the directory |
| [erc-7573-0.1.0](erc-7573-0.1.0/) | Earlier two-interface snapshot | Reference only |

The DvP prototype stops short of full settlement. Its asset and payment methods
cannot substitute for the [current ERC-7573 contracts](../ercs/erc-7573/contracts/).
The framework's [Pontes integration](../smart-product-framework/base/dvp/pontes/)
is maintained separately.

## Historical material

The [original framework history](smart-product-framework/history/) includes Java
demos, schemas, documentation, diagrams and the [earlier TextResource](smart-product-framework/history/TextResource.sol).
That contract leaves `chunkIndex` unindexed in `ChunkAppended`. The runnable
example indexes it. The other 19 Solidity sources and four XML/XSLT files were
identical and are kept once in [contracts](smart-product-framework/contracts/)
and [resources](smart-product-framework/resources/).

The Java files are excerpts. Use the [pinned renderer project](https://gitlab.com/finmath/representable-contract-state/-/tree/60214901aec2286cfa45fb6170edb2fd98a51065)
for the original Java build. See the [license](smart-product-framework/LICENSE)
and [notice](smart-product-framework/NOTICE).
