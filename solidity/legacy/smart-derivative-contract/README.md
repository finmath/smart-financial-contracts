# Legacy Smart Derivative Contract

This package retains the original SDC implementations and the compiler settings
used by the derivative project. Its [ISDC interface](contracts/sdc/ISDC.sol)
accepts a single counterparty at inception. The [current ERC-6123 interface](../../ercs/erc-6123/contracts/ISDCTrade.sol)
takes both participants and returns a trade ID. The original settlement token
calls `afterTransfer(uint256,bool)`, while the [ERC-6123 callback](../../ercs/erc-6123/contracts/IAsyncTransferCallback.sol)
takes `(bool,uint256,string)`. Changing interfaces requires updating the
contracts, callers and lifecycle tests together.

| Source | Purpose |
| --- | --- |
| [SDC](contracts/sdc/SDC.sol) | Abstract trade and settlement lifecycle |
| [SDCDefaultable](contracts/sdc/SDCDefaultable.sol) | Failure-to-pay handling |
| [SDCOwnBalance](contracts/sdc/SDCOwnBalance.sol) | Prefunding and internal balances |
| [IERC20Settlement](contracts/sdc/IERC20Settlement.sol), [ERC20Settlement](contracts/sdc/ERC20Settlement.sol) | Settlement token interface and implementation |
| [ERC20SettlementTrigger](contracts/sdc/ERC20SettlementTrigger.sol) | Transfer trigger prototype |

See the [original lifecycle notes](doc/SDC.md) for historical context.

## Build and test

Use the Node.js 16 runtime pinned by the [legacy CI job](../../../.github/workflows/test.yml)
and run from the repository root.

```sh
cd solidity/legacy/smart-derivative-contract
npm ci --ignore-scripts
npm run build
npm test
```

Hardhat 2 runs the tests on an isolated local chain. The links in
`contracts/legacy/` bring the sibling [DvP](../dvp/contracts/) and
[smart bond](../smart-bond/contracts/SmartBondContract.sol) sources into this
build. Preserve symlinks when checking out the repository. The bond imports
`contracts/sdc/ISDC.sol` and `contracts/sdc/ERC20Settlement.sol` from this
Hardhat project. The SDC contracts do not import either prototype.

The five active tests in [test/legacy/dvp](test/legacy/dvp/) exercise the old
DvP prototype through transfer inception. They do not cover the SDC variants
or a complete settlement. The [historical bond tests](test/legacy/smart-bond/SDCBond.js)
are commented out. The [ERC-6123 tests](../../ercs/erc-6123/test/) exercise the
separate reference implementation.
