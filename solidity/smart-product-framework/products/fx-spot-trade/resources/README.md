# FX Spot Trade XML profile

[fx-spot-trade-template.xml](fx-spot-trade-template.xml) represents the latest
trade and the trade history in the standalone v1 `SmartFinancialProduct`
envelope. [Envelope schema](../../../../legacy/smart-product-framework/history/representable-contract-state-core/src/main/resources/xsd/smart-product-framework/smart-financial-product-envelope.xsd).

| Selector | Value |
| --- | --- |
| Envelope namespace | `urn:smart-product-framework:financial-product:1.0` |
| `schemaVersion` | `1.0.0` |
| Product `type` / `typeVersion` | `FxSpotTrade` / `1.0.0` |
| Terms `type` / `version` | `FxSpotTradeState` / `1.3.0` |
| Terms namespace | `urn:example:fx-spot-trade` |

`DeploymentState` exposes the shared settlement router. `ProductResources`
contains `ProductTermsTemplate` with the inline `FxSpotTrade` state and a
`ProductDocumentationTemplate` stylesheet reference. All calls are evaluated
at one fixed block. The state profile is defined in
[fx-spot-trade-state.xsd](fx-spot-trade-state.xsd).

The main template follows the latest `tradeId`, including its terminal state.
Earlier trades remain accessible through `getTrade(id)` and as XML parts. Amounts stay
signed integers in the token's smallest unit, viewed from the inceptor: positive
receives and negative delivers. `tradeData` and `initialSettlementData` remain
escaped, opaque strings; their contents are not inserted as XML nodes.

The framework publishes the [FX terms fragment](../../../deployment/fx-spot-trade-terms.xml)
as a finalized resource in the v2 envelope. Its `FxSpotTradeState` profile
version 1.3.0 includes `SettlementRouter` in the FX state. Both profiles use
`urn:example:fx-spot-trade` and render with the same example stylesheet.
[Framework resource publication](../README.md)

## Open trades and individual parts

Both contracts expose `statePartIndexXmlTemplate()` and keep
`statePartXmlTemplate(0)` as an alias for the renderer.

1. Render `/xml/part?contract=ADDRESS&partid=0&block=NUMBER`. The
   [index](fx-spot-trade-index-template.xml) contains the router, parties,
   tokens, `LastTradeId`, `evmstate:part-range` and `OpenTrades`. Before the first inception
   `LastTradeId` is `0` and there are no trade parts.
2. Read each positive ID from `1` through `LastTradeId`, inclusive, at the
   same contract and block. IDs are consecutive, including after cancellation.
   Treat them as decimal integers with up to 64 digits.
3. For pending trades alone, fetch the part IDs in `OpenTrades`.

For example, the index contains these elements while trade 2 is pending.

```xml
<LastTradeId>2</LastTradeId>
<evmstate:part-range first="1" last="2"/>
<OpenTrades>
  <Trade><PartId>2</PartId></Trade>
</OpenTrades>
```

Only one trade can be pending on this contract. Settlement or cancellation
empties the list and preserves `LastTradeId`. Rendering the index never scans
history. The existing `/xml` view still shows the latest lifecycle and terms
alongside the open list.

In both envelopes, renderer 2.9.0 resolves `evmstate:include-parts` in `/xml`.
`Trades` contains the records from 1 through `lastTradeId()` in ascending order
at the requested block. It is empty before the first inception. The index
retains `evmstate:part-range`. The inherited operator approvals cannot be
enumerated and remain outside the XML.

Use the decimal trade ID directly as the ERC-8100 `partid`. Part numbers are
`namespace * 10^64 + localId`. Namespace 0 uses ID 0 for the index and IDs
1 through 10^64 − 1 for trades. Unissued trade IDs and other namespaces
revert with `UnknownPart`. The trade-specific getters also reject ID 0.
IDs are local to the contract on its chain.

The [part template](fx-spot-trade-part-template.xml) renders a single
`FxSpotTrade` element with the shared parties, tokens and router. Its lifecycle
and terms use `evmstate:args="$partId"` so they always refer to the selected
record. Settlement and cancellation retain the part. For example, compare
`/xml/part?contract=ADDRESS&partid=1` and `/xml/part?contract=ADDRESS&partid=2`
after the second trade. Append `&block=NUMBER` to read either record at a
specific block at or after its inception.

## Relationship to FpML

FpML's [`fxSingleLeg`](https://www.fpml.org/about/product-summary/) represents FX
spot and forward trades. It is the semantic reference for these two currency-token
legs. This profile describes on-chain token state; it is not a schema-conformant
FpML confirmation document and does not use the FpML namespace.

| Contract state | FpML projection |
| --- | --- |
| `baseToken`, `position` | `exchangedCurrency1` |
| `quoteToken`, `paymentAmount` | `exchangedCurrency2` |
| Inceptor and counterparty | Each leg's payer and receiver references, chosen from the amount's sign |
| Absolute token amount | `paymentAmount/amount`, divided by `10^decimals` to obtain currency units |
| Two scaled amounts | `exchangeRate`, with an explicit quote convention |

For a positive signed amount, the counterparty pays the inceptor; for a negative
amount, the inceptor pays the counterparty. A quote-per-base rate is
`(abs(paymentAmount) / 10^quoteDecimals) / (abs(position) / 10^baseDecimals)`.

A complete FpML projection needs trusted currency codes, token decimal scales,
party identifiers, a contractual value date and a quote convention. The contract
does not supply all of these. Token symbols are not ISO currency codes, and the
snapshot block date is not a contractual value date. The repository's
[FpML 5.9 confirmation schema](../../../../../src/main/resources/schemas/fpml-schemas/fpml-fx-5-9.xsd)
requires two payment legs, settlement date information and an exchange rate;
[payment amounts](../../../../../src/main/resources/schemas/fpml-schemas/fpml-shared-5-9.xsd)
are nonnegative quantities in currency units.

[CDM](https://cdm.finos.org/docs/product-model/#settlementpayout) can also model FX
spot and PvP settlement. Its documented
[serialization](https://cdm.finos.org/docs/serialization/) is JSON, so this XML
profile does not claim a standardized CDM serialization.

## Documentation and generation

[fx-spot-trade-documentation.xslt](fx-spot-trade-documentation.xslt) formats the
business state as HTML. The envelope references its exact bytes through a base64
data URI and a Keccak-256 integrity digest; no resource contract is needed.
After verifying the digest, apply the stylesheet to the rendered v1 or v2
envelope or to its `FxSpotTrade` element. The [framework walkthrough](../README.md#inspect-the-trade-in-the-renderer)
uses `/xml/transform` with the full v2 document and a separate on-chain stylesheet.
Use secure XSLT processing with external access and extension functions disabled.

After editing the XML or stylesheet, run from `solidity/smart-product-framework/products/fx-spot-trade/`:

```sh
python3 scripts/generate-xml-template.py
```

The generator requires Python 3 and Foundry's `cast`. It refreshes the stylesheet
reference and digest in the XML, then emits
[FxSpotTradeXml.sol](../../../modules/fx/FxSpotTradeXml.sol), which supplies the contract's
`stateXmlTemplate()`, `statePartIndexXmlTemplate()` and `statePartXmlTemplate(uint256)` responses.

New factory/trade deployments emit this envelope. Existing deployments retain
their original template bytes. From the [standalone example](../../../../erc-8100-examples/fx-spot-trade/README.md),
run `npm ci`, `forge build` and `mvn -B -f test/xml/pom.xml test` to validate real renderer output on an isolated chain (Java 21).
