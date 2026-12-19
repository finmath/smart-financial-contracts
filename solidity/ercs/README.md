# ERC reference contracts

The revisions below identify snapshots from the local finmath/ERCs repository.
They are draft references. The Solidity sources come from `assets/erc-<number>`
and the specifications from `ERCS/`. Local links point into this repository.

| Specification | Contracts | Source revision and local differences |
| --- | --- | --- |
| [ERC-6123](erc-6123/erc-6123.md) | [Smart derivative contracts](erc-6123/README.md) | Compared with `835ae90e`. The interface declarations and FX reference match. The local derivative implementation supports authorized operators through `TradeAuthorizable`. |
| [ERC-7573](erc-7573/erc-7573.md) | [Conditional decryption for DvP](erc-7573/README.md) | `835ae90e`, package 0.9.0. All seven contracts match the framework's pinned npm package. The [bond settlement sequence](erc-7573/doc/cross-chain-bond-dvp.puml) is local. |
| [ERC-8087](erc-8087/erc-8087.md) | [Encrypted calls](erc-8087/README.md) | `a5dc85e4` on `feature/ERC-EncryptedCallArguments`. This draft is absent from the other snapshot. |
| [ERC-8100](erc-8100/erc-8100.md) | [Representable state](erc-8100/README.md) | `835ae90e`, package 0.4.0. The three contracts match `representable-contract-state` at `440bdb49`. The [standalone examples](../erc-8100-examples/README.md) import these contracts. |

## Compatibility notes

- **Trade authorization.** The framework and standalone FX package use the local
  [ERC-6123 package](erc-6123/contracts/). Replacing its `SDCSingleTrade` with
  the direct-caller reference would remove operator support. The
  [legacy derivative package](../smart-derivative-contract/doc/README.md) uses a separate ABI.
- **DvP.** The [previous 0.1.0 snapshot](../legacy/erc-7573-0.1.0/) contained
  only the locking and decryption interfaces. The current snapshot includes the
  inception callback, key generation and oracle interfaces. The key oracle and
  callback signatures and indexed event fields agree with `finmath-decryption-oracle`
  at `d58a83a`. The older `finmath-dvp-decryption-oracle` at `020afa2` uses
  single-key verification. Upgrading that service requires coordinated changes
  to its callers and callbacks. The framework still resolves `@finmath.net/dvp`
  from its lockfile.
- **Encrypted calls.** The `ICallDecryptionOracle` declarations agree with
  `finmath-decryption-oracle` at `d58a83a`. Its implementation and router differ
  from the ERC reference. Use the reference here when reviewing the draft.
- **Text resources.** The [reference implementation](erc-8100/contracts/TextResource.sol)
  requires a nonzero hash at construction and limits uploads to 32 chunks.
  The [framework implementation](../smart-product-framework/base/erc8100/TextResource.sol)
  still supports staged publication without an initial commitment. A migration
  needs a review of publishers and staged-upload tests before changing that behavior.
