# DvP Solidity implementation

## Description

Transfer identifiers and participant addresses are indexed for log filtering.
Amounts and key material remain in the event data. Event consumers must use the
ABI matching the deployment; indexing changes the topic/data layout.
The maintained framework uses the indexed events from
[`@finmath.net/dvp@0.10.0`](https://www.npmjs.com/package/@finmath.net/dvp/v/0.10.0).

### Provided Contracts and Tests

- `contracts/ILockingContract.sol` - Contract locking transfer with given encrypted keys or hashes.
- `contracts/IDecryptionContract.sol` - Contract performing conditional upon transfer decryption (possibly based on an external oracle).

