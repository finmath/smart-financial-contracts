# ERC reference contracts

The revisions below identify snapshots from the local finmath/ERCs repository.
They are draft references. The Solidity sources come from `assets/erc-<number>`
and the specifications from `ERCS/`. Local links point into this repository.
The framework and maintained examples consume [published npm dependencies](../smart-product-framework/README.md#source-dependencies).
Their builds do not read these snapshots.

| Specification | Contracts | Source revision and local differences |
| --- | --- | --- |
| [ERC-6123](erc-6123/erc-6123.md) | [Smart derivative contracts](erc-6123/README.md) | Compared with `835ae90e`. The interface declarations and FX reference match. The local derivative implementation supports authorized operators through `TradeAuthorizable`. |
| [ERC-7573](erc-7573/erc-7573.md) | [Conditional decryption for DvP](erc-7573/README.md) | `835ae90e`. All seven contracts match `@finmath.net/dvp@0.9.0`. The [bond settlement sequence](erc-7573/doc/cross-chain-bond-dvp.puml) is local. |
| [ERC-8087](erc-8087/erc-8087.md) | [Encrypted calls](erc-8087/README.md) | `a5dc85e4` on `feature/ERC-EncryptedCallArguments`. This draft is absent from the other snapshot. |
| [ERC-8100](erc-8100/erc-8100.md) | [Representable state](erc-8100/README.md) | `835ae90e`. The three contracts match `representable-contract-state` at `440bdb49` and npm release 0.4.0. |

## Compatibility notes

- **Trade authorization.** The framework and FX demo use `ISDCTrade`,
  `TradeAuthorizable` and `TradeIdGenerator` from `@finmath.net/sdc@0.10.0`.
  The local snapshot carries the same version number, but its settlement ABI
  differs. The npm release uses signed transfers and `initiateSettlement(address)`.
  Its `SDCSingleTrade` supports one delegate per party. The
  [legacy derivative package](../legacy/smart-derivative-contract/README.md) uses a separate ABI.
- **DvP.** The [previous 0.1.0 snapshot](../legacy/erc-7573-0.1.0/) contained
  only the locking and decryption interfaces. The current snapshot includes the
  inception callback, key generation and oracle interfaces. The key oracle and
  callback signatures and indexed event fields agree with `finmath-decryption-oracle`
  at `d58a83a`. The older `finmath-dvp-decryption-oracle` at `020afa2` uses
  single-key verification. Upgrading that service requires coordinated changes
  to its callers and callbacks. The framework uses `@finmath.net/dvp@0.10.0`,
  which keeps the 0.9.0 function signatures and indexes additional event fields.
  Use the ABI of the deployed contract when decoding logs.
- **Encrypted calls.** The `ICallDecryptionOracle` declarations agree with
  `finmath-decryption-oracle` at `d58a83a`. Its implementation and router differ
  from the ERC reference. Use the reference here when reviewing the draft.
- **Text resources.** The [reference implementation](erc-8100/contracts/TextResource.sol)
  requires a nonzero hash at construction and limits uploads to 32 chunks.
  The [framework implementation](../smart-product-framework/base/erc8100/TextResource.sol)
  still supports staged publication without an initial commitment. A migration
  needs a review of publishers and staged-upload tests before changing that behavior.
