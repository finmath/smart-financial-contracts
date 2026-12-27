# finmath smart derivative contracts

---

## Smart Contract Specification (Solidity)

### Smart Derivative Contract (ERC-6123)

See https://eips.ethereum.org/EIPS/eip-6123

### Secure Delivery-versus-Payment (ERC-7573)

See [ERC 7573](erc-7573.md).

### Unit Tests

Use Node.js 22.13 or newer for the ERC-6123 reference implementation.

```shell
cd solidity/ercs/erc-6123
npm ci
npm test
```

Use Node.js 16 for the original SDC, DvP and smart bond prototypes.
This build compiles all three and runs the legacy DvP tests.

```shell
cd solidity/legacy/smart-derivative-contract
npm ci --ignore-scripts
npm test
```

