# Encrypted Hashed Argument Call - Decryption Oracle Solidity Implementation

## Description

The interfaces in this proposal model a generic **function execution with encrypted arguments** using a stateless
*Call Decryption Oracle*.

The scheme separates

1. a reusable, verifiable container for **encrypted-hashed arguments**, and
2. a **call descriptor** specifying who may trigger the execution, which contract and function are called, and which
   arguments are bound via a hash commitment.

A user (or contract) submits

- an `EncryptedHashedArguments` blob (ciphertext + `argsHash`), and
- either a transparent or encrypted `CallDescriptor`,

to a `CallDecryptionOracle` contract. An off-chain operator (the call decryption oracle) then

1. decrypts the call descriptor (if encrypted) and the arguments,
2. verifies that the plaintext arguments match the committed `argsHash`, and
3. calls back into the `CallDecryptionOracle`, which executes the target function with the decrypted arguments.

The receiving contract can verify that the arguments it sees correspond to a previously stored `argsHash`, and may pass
these arguments on to other contracts which can repeat this verification.

This ERC is designed to be compatible with the ERC-7573 **Key Decryption Oracle** pattern: an existing keys oracle
implementation can be extended with this call decryption functionality, or both can be operated as separate services.

## Reference contracts

- [ICallDecryptionOracle](contracts/ICallDecryptionOracle.sol) defines the argument
  and call descriptors, request, fulfillment and rejection methods and events.
- [CallDecryptionOracle](contracts/CallDecryptionOracle.sol) implements the interface.
- [CallDecryptionOracleRouterContract](contracts/CallDecryptionOracleRouter.sol)
  includes its own interface for single-file compilation. Its example uses
  `store`, `decrypt`, `decryptedArgumentsReceiver` and `execute`. The same file
  contains the example target `demoTargetFunction`.

The source README referred to a separate `CallDecryptionOracleDemoContract.sol`.
That file is absent from the [pinned ERC snapshot](../README.md). The separate
demo in `finmath-decryption-oracle` is under `oracle-execution/src/main/solidity/legacy/`
and uses a different sequence.

## Diagrams

- [Transparent call with encrypted arguments](doc/encrypted-arguments-transparent-call-flow.svg)
- [Encrypted call with encrypted arguments](doc/encrypted-arguments-encrypted-call-flow.svg)
