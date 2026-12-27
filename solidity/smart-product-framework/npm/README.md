# Smart Product Framework

Solidity contracts for building financial products and their factories.
The framework manages participants, product definitions, offerings and trade
requests. Each product defines its own terms, validation and settlement logic.

By Christian P. Fries and Raphael Prandtl.

## Install

```sh
npm install --save-exact @finmath.net/smart-product-framework
```

The package contains Solidity sources. Compile them in your project with the
optimizer enabled. The examples are tested with Solidity 0.8.26.

```solidity
import {AbstractProduct} from "@finmath.net/smart-product-framework/base/products/AbstractProduct.sol";
import {AbstractProductFactory} from "@finmath.net/smart-product-framework/base/productFactories/AbstractProductFactory.sol";
import {CouponMath} from "@finmath.net/smart-product-framework/modules/fixed-income/CouponMath.sol";
import {FxSpotTrade} from "@finmath.net/smart-product-framework/modules/fx/FxSpotTrade.sol";
```

## Create a product and factory

Start with `examples/PaymentNotice.sol` in the installed package. It shows a
product that records an amount and due date and a factory that creates it.
The notice makes no transfers.

1. Copy the example to your project and change the import prefix from
   `../base/` to `@finmath.net/smart-product-framework/base/`.
2. Define your terms and validation in the product. Implement `_productType`
   and `_termsProfile` for the ERC-8100 state representation.
3. Decode your payload in the factory's `_deployProduct` and pass
   `params.common` to the product. The example uses `abi.encode(amount, dueDate)`
   with a `uint256` amount and a `uint64` Unix timestamp in seconds.
4. Link `ProductLib` into the factory, deploy it against the product registry,
   and publish a definition with a finalized XML terms template. An approved
   participant can configure an offering and create a product through its program.

## Package contents

| Path | Purpose |
| --- | --- |
| `base/` | Participant and product registries, trading programs, product and factory abstractions, indications and ERC-8100 resources |
| `modules/fixed-income/` | Quote interfaces and coupon arithmetic for ACT/360, ACT/365 Fixed and ACT/ACT ICMA |
| `modules/fx/` | Reusable FX trade, XML representation and ERC-20 payment-versus-payment router |
| `examples/PaymentNotice.sol` | Example product and factory |
| `resources/` | Product envelope schema and XML parameter glossary |

`CouponMath.amountPerUnit` rounds half-up once per calculation amount, after
applying the day-count fraction. Multiply the result by the number of units.
The compiler inlines this function, so it needs no separate library deployment.

The [source repository](https://github.com/finmath/smart-financial-contracts/tree/main/solidity/smart-product-framework)
also includes the fixed-rate bond and FX spot reference products, their
factories, deployment examples and tests.

## Licenses

The Solidity files carry individual SPDX identifiers. The package includes
the MIT and CC0-1.0 terms in `MIT.txt` and `CC0.md`, and the framework's
original `LICENSE.txt` and `NOTICE`. Dependencies retain their own licenses.
