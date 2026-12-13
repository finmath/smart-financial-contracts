# Fixed-rate bond factory, issuance and coupon calculation

The factory can reference `FixedRateBondSchemas`, which describes the inputs for non-binding trade requests and bond issuance. During construction, the bond calls `FixedRateBondSpec` to validate its terms and coupon schedule. The bond calculates the amounts due and exposes them for document rendering. `FixedRateBondCouponSettlement` handles coupon payments.

## 1. Trade request and issuance schemas

Applications use ERC-165 to check whether the factory supports `IProductSchemaSource`. Its `schemaProvider()` getter returns the optional provider's address. On that contract, `IProductSchemas.tradeRequestSchema()` describes the request and `IProductSchemas.deploymentSchema()` describes the full issuance terms, including the coupon schedule. Both return versioned JSON with ordered `abiInputs`, field descriptions, fixed conventions and a glossary reference.

The six terms stored in the buyer's request take precedence. When fulfilling the request, the provider can explicitly select a current quote to prefill additional fields. The client checks the source, content and, where available, the publication version. Remaining fields use the declared field defaults, then type defaults. The form shows the source of each suggestion and whether the action is available at the selected block. The parties agree to the terms when the trade is confirmed on the product. [Fields and example](README.md#trade-request-and-issuance-forms)

The earlier partial JSON view used a `partId` to identify the issuance schema. The ABI now exposes it through `deploymentSchema()`.

`IJSONRepresentableState.stateJsonTemplate()` could return the same string, but the local reference interface defines this method as the canonical JSON view of contract state. Consider two blocks immediately before and after issuance. The input schema stays the same, while the result of `isFactoryDeployedProduct(bond)` changes. The registry relies on that result to verify provenance. A canonical factory view would need to let clients reconstruct that state. Keeping an additional list of all bonds solely for schema discovery would waste storage. A future full representation of the factory could include the deployment schema. The ERC-8100 draft reserves the JSON signatures and defines the XML binding profile. [Local reference interfaces](../../erc8100/IRepresentableState.sol) · [ERC-8100](https://ercs.ethereum.org/ERCS/erc-8100#rationale)

The registry checks the factory and the finalized terms template. A product-specific encoder can prepare either payload directly. If the factory lacks the extension or returns the zero address, the generic form client reports `NO_PRODUCT_FORM_SCHEMA`. To change providers, publish a new definition revision with a factory configured for the desired provider address. [Schema interfaces](../../smartProductFramework/productFactories/IProductSchemas.sol)

For each definition revision, the provider's trading program can select its own indication or a third party's. The factory determines the accepted category. Buyers can discover the provider's programs in the participant registry and read the selected program's assignment before submitting a request. Each new revision requires a fresh assignment. The optional ERC-165 interface `IActiveQuotes` specifies how to read quotes and interpret their units. Buyers can fill in the form manually if the source lacks this interface. [Trading program](../../smartProductFramework/trading/TradeableProductProgram.sol) · [Quote interface](../../smartProductFramework/productIndications/IActiveQuotes.sol)

## 2. Product conventions and glossary

`FixedRateBondSpec.sol` defines the shared term types, the typed day-count convention and three decimal scales. Nominal amounts use two decimal places. Issue price and redemption value use four decimal places as percentages of par. The annual coupon rate also uses four decimal places as a percentage. The price and rate scales remain separate because they describe different quantities.

The bond and schema share this specification. A single mapping translates the internal ICMA value to the published code `ICMA_ACT/ACT`. Templates can query `amountScale()`, `percentageScale()`, `rateScale()` and `dayCountConvention()`. The bond uses the same percentage scale for issue price and redemption.

The XML glossary defines references such as `decimal2` and `decimal4` for clients. Solidity uses values known at compile time. The integration test resolves every reference in the published JSON against the actual XML. It checks ABI types, scales, the day-count code and allowed frequencies against the getters and issuance behavior. Payments require no XML parsing. [Product specification](FixedRateBondSpec.sol) · [Parameter glossary](../../../resources/deployment/parameter-glossary.xml)

## 3. Pinning the glossary version

`FixedRateBondSchemas` checks the resource type, media type, finalization status and `GLOSSARY_HASH`. Finalization fixes the content at the given address. The resource type identifies its role, and the media type identifies the format. The hard-coded hash verifies the exact XML bytes reviewed for this implementation. Another address can supply identical content.

A future provider could accept an approved, finalized resource at construction and store its address and content hash immutably. The same provider implementation could then support an extended glossary. The publisher of the product definition would be responsible for verifying that existing entries such as `decimal2` retained their precise meaning. The resource type alone cannot guarantee this.

## 4. Factory code and EVM contract creation

The original factory used `new FixedRateBond(...)`, embedding the bond's creation code, including the constructor, in the factory's **runtime bytecode**. Transaction payload length affects decoding costs and memory use for the coupon schedule. The factory must already meet the code size limit when deployed, before the first issuance. [Creating contracts in Solidity](https://docs.soliditylang.org/en/latest/contracts.html#creating-contracts) · [EIP-170 size limit](https://eips.ethereum.org/EIPS/eip-170)

The following experiments predate the changes to the factory interface and coupon calculation. All builds used the same Hardhat compiler input, Solidity 0.8.26, Shanghai, `viaIR` and one optimizer run. The runtime size limit applies separately to each contract and each externally deployed library.

| Variant | Factory bytes | Other measurements | Result |
|---|---:|---|---|
| Baseline with an external deployment library | 21,892 | 2,684 bytes available in the factory | Within limit |
| Only the JSON function inlined | 25,072 | Initialization remains external | 496 bytes over |
| Only initialization moved into the bond constructor | 25,072 | Bond creation code grows from 19,709 to 22,889 bytes | 496 bytes over |
| Both JSON and initialization inlined | 28,252 | Factory still contains `new FixedRateBond` | 3,676 bytes over |
| Only contract creation linked externally | 5,441 | Creation library uses 23,448 bytes with 1,128 bytes to spare | Both within limit |

The optional schema provider generates the JSON. The factory receives its address at construction. The bond constructor decodes the payload once and calls `FixedRateBondSpec.validate(payload, block.timestamp)`. The specification checks that the denomination divides the total nominal amount evenly, that issuance dates are in order and that coupon periods align with the reference dates without gaps. Passing the timestamp explicitly allows stateless checks of maturity and payment windows. The bond stores the validated periods and includes its own address in the terms hash.

The externally linked library `FixedRateBondCreator` contains the creation code for `new FixedRateBond(...)`. It runs in the factory's context through `DELEGATECALL`. The bond therefore sees the factory as its creator, records `productFactory = msg.sender` and includes the bond address in its terms hash. A regular external call to a separate deployer would change the sender. Both linked variants use standard Solidity mechanisms. [AbstractProduct](../../smartProductFramework/products/AbstractProduct.sol) · [Solidity libraries](https://docs.soliditylang.org/en/latest/contracts.html#libraries)

Link `ProductLib`, `FixedRateBondSpec` and `FixedRateBondCouponSettlement` into the creator, then link the creator into the factory. The external pure function `FixedRateBondSpec.validate` keeps validation logic out of the bond's creation code at the cost of one library call per issuance. Factories using the same implementation on the same chain can share a creator and its deployed validation library. [Example deployment](README.md#components-and-scope)

## 5. Calculating a coupon in one call

The pure function `CouponMath.amountPerUnit(principal, rate, rateScale, convention, period)` takes the denomination in minor currency units, the annualized percentage rate, its decimal scale, the typed day-count convention and the accrual period. `period` includes unadjusted start and end dates plus the reference dates and frequency required for ICMA. This bond uses the unadjusted period end as the reference end. The actual payment date determines only when payment is due.

| Convention | Year fraction numerator | Denominator |
|---|---|---|
| ACT/360 | Actual calendar days in the accrual period | 360 |
| ACT/365 Fixed | Actual calendar days in the accrual period | 365, including in leap years |
| ACT/ACT ICMA within one reference period | Actual calendar days in the accrual period | Days in the regular reference period × coupons per year |

The library validates the inputs for the selected convention and represents the year fraction as a ratio of integers. For a scaled percentage rate, the coupon per unit is `floor(principal × rate × numerator / (100 × 10^rateScale × denominator))`. The calculation preserves precision until this final rounding step. Actual days come from UTC calendar dates. Explicit reference dates let the generic interface represent short periods. Long ICMA stubs would require multiple reference periods. This bond supports regular ICMA periods and an optional short first period. [Calculation rules](../../smartProductFramework/products/CouponMath.sol)

The compiler inlines `CouponMath.amountPerUnit` in the bond. Both coupon queries and payment requests use this local calculation. `couponSchedule()` reports the rounded coupon per unit. `couponAmount(index)` multiplies it by the number of units to determine the total due. In the test case, three units at 206 minor currency units each yield 618. Calculating on the aggregate nominal amount would yield 619. [Coupon test cases](../../../test/CouponMath.t.sol)

`FixedRateBondCouponSettlement` checks the payment request, associates the payment ID with the coupon and handles callbacks from the payment module. On success or failure it verifies the released key and records the outcome in the payment status. The bond performs the ERC-6123 handshake and exposes the document status, payment frequency and state version. [Coupon settlement](FixedRateBondCouponSettlement.sol) · [Fixed-rate bond](FixedRateBond.sol)

## 6. Shared term types and acceptance criteria

The three structs in `FixedRateBondSpec.sol` describe the terms, coupon periods and outer payload tuple. Encoders must preserve field order, ABI widths and the dynamic array of periods. [Term types and issuance rules](FixedRateBondSpec.sol)

The implementation must meet five acceptance criteria.

1. A client discovers the schema provider through the registry and factory, reads the schema and glossary, and matches the reference encoder's payload. Calling `createProduct` produces a bond with the same terms and periods.
2. The bond identifies its factory, the registry verifies provenance and an independent calculation using the deployed bond address reproduces the terms hash. The ERC-6123 handshake confirms the resulting agreement hash, including the legal documentation, asset token and payment module.
3. The schema, public convention getters and glossary agree. Incorrect resource bytes or type cause deployment of `FixedRateBondSchemas` to fail. Several factories can share a schema provider.
4. The coupon payment equals both `couponAmount(index)` and the per-unit amount from `couponSchedule()` multiplied by the unit count. Tests cover regular and short ICMA periods, both fixed denominators, leap years, invalid reference dates, large inputs and per-unit rounding.
5. The factory, creator and bond deploy under standard EVM size limits. Size and gas measurements using identical inputs document the cost of this design.

### Contract sizes in the build with an optional schema provider

In the measured Solidity 0.8.26 framework build, `FixedRateBondFactory` used 1,935 bytes of runtime code. The reusable `FixedRateBondSchemas` used another 8,838 bytes and was needed only for generic forms. The creator used 23,239 bytes and each bond instance used 19,268 bytes.

### Historical contract sizes before the schema provider

This Solidity 0.8.26 build included both schemas in the factory's runtime code.

| Contract | Bytes |
|---|---:|
| `FixedRateBondFactory` with request and issuance schemas | 10,234 |
| `FixedRateBondCreator` | 23,237 |
| `FixedRateBondSpec` | 3,150 |
| `FixedRateBond` | 19,266 |
| `FixedRateBondCouponSettlement` | 3,144 |

Inlining issuance validation increased the creator's size to 25,142 bytes in the comparison build. Linking `FixedRateBondSpec.validate` left 1,339 bytes to spare. The bond constructor calls this function once per issuance.

### Historical measurements before separating coupon settlement

Both runs used the local Hardhat chain with size limits enabled. Each measured direct issuance through `TradingContract.issueProduct` after setting up the same demo with two coupon periods. Both ABI payloads had the hash `0x4fc10578c663ff5ed75034131031ea7189a738bb296c4eb32743034bc3a2b04b`. Deployment and issuance gas figures came from transaction receipts. The schema read used `estimateGas`.

| Measurement | Before refactoring | With creator and direct schema |
|---|---:|---:|
| Factory runtime code, bytes | 21,892 | 6,588 |
| External deployment library or creator runtime code, bytes | 8,799 | 23,477 |
| Issued bond runtime code, bytes | 17,735 | 17,735 |
| Factory deployment, gas | 4,816,228 | 1,530,532 |
| Initial deployment of factory and three linked libraries, gas | 9,710,061 | 9,654,676 |
| Schema read, estimated gas | 72,219 | 67,262 |
| Issuing another bond with two coupon periods, gas | 3,901,266 | 3,895,761 |

The initial deployment included `ProductLib`, the former `FixedRateBondLib`, the corresponding creation or deployment library and the factory. Both columns exclude shared infrastructure such as the registry and glossary. In this comparison the creator had 1,099 bytes to spare under the runtime code limit.
