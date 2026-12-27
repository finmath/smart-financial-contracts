# Fixed-rate bond with an existing ERC-20 asset

This example runs `FixedRateBond` and `FixedRateBondFactory`
against the maintained Smart Product Framework. The factory selects an existing
ERC-20 asset and a local payment adapter. Asset units and cash move between the
issuer's and buyer's wallets on the local test chain.

From `solidity/smart-product-framework/`, run:

```sh
npm ci
npm run build
npm test
```

The executable walkthrough is
[`FixedRateBondDemoTest.js`](../../test/FixedRateBondDemoTest.js), with deployment
and term construction in
[`fixedRateBondDemo.js`](../../test/helpers/fixedRateBondDemo.js).
It needs no RPC endpoint, wallet, external service or real money. Normal Ethereum
contract-size limits remain enabled, including for factory deployment.

## Trade request and issuance forms

Read the factory address and revision from `registry.getProductDefinition(id)`.
The fixed-rate bond factory exposes `IProductSchemaSource.schemaProvider()`. When
configured, that address identifies an `IProductSchemas` contract with one
JSON descriptor per stage. The optional schema extension is used by form clients.

| Getter | ABI inputs |
| --- | --- |
| `IProductSchemas.tradeRequestSchema()` | One `request` tuple with `initialAggregateAmount`, `maturityDate`, `settlementDate`, `interestRate`, `couponsPerYear` and `issuePrice`, in that order. The receiving program records the requesting participant. |
| `IProductSchemas.deploymentSchema()` | One `payload` tuple with the full `terms` and `couponPeriods[]`. The issuer supplies the buyer, denomination, applicable dates, redemption percentage and complete coupon schedule alongside the requested economic inputs. |

Each descriptor's `abiInputs` gives the ordered Solidity ABI parameters. Each leaf in `fields`
has a product-specific label and a `typeRef` into the XML glossary. For example,
`terms.initialAggregateAmount` and `terms.specifiedDenomination` both reference
`decimal2`. A nominal amount entered as `600.06` encodes as the integer
`60006`. Read the glossary on the same chain at `glossary.address` and verify
`keccak256(content())` against `glossary.contentHash`.

### Reviewing a request and selecting a quote

The buyer reads the indication assigned by the issuer's desk for this definition
revision. Another desk can assign a different indication. A new revision requires a
fresh assignment via `setProductIndication(definitionId, version, indicationAddress, indicationId)`.
The assignment may point to a compatible third-party indication. The client probes it
for the optional `IActiveQuotes` ERC-165 capability before reading the active quotes.

The following example assumes the settlement configuration establishes EUR, and the
buyer wants EUR 600.06. Supply the actual product or settlement currency from that
configuration. Each quote's own currency is the other side of the comparison.
Run the examples from `solidity/smart-product-framework/` with the product registry and the
`ParticipantRegistry` at `registry.participantRegistryAddress()`. The buyer selects
a program from the issuer's active programs. The form checks that the selected
program belongs to this product catalog. [Form client](../../client/productForm.js)

```js
import { AbiCoder, getAddress } from "ethers";
import { loadProductForm } from "./client/productForm.js";

const programs = await participants.activeProgramsOf(issuerAddress);
const issuerDeskAddress = getAddress(selectedProgramAddress);
if (!programs.includes(issuerDeskAddress)) throw new Error("Select an active program of this issuer");
const common = { registry, definitionId, recipientDesk: issuerDeskAddress, settlementCurrency: "EUR" };
const requestForm = await loadProductForm({
    ...common, kind: "tradeRequest", actingParticipant: buyerAddress,
    nominal: { value: "60006", scale: 2 }
});
console.table(requestForm.quoteSelection.options.map(option => ({
    symbol: option.symbol, currency: option.currency, currencyCheck: option.currencyStatus,
    dayCount: option.dayCountConvention, minimumE8: option.minNotionalE8,
    maximumE8: option.maxNotionalE8, nominalCheck: option.nominalStatus
})));

// After submission, use the requestId from TradeRequested on this issuer's desk.
const issue = { ...common, kind: "deployment", actingParticipant: issuerAddress, requestId };
const issueForm = await loadProductForm(issue);
console.log(issueForm.definitionStatus, issueForm.action.status, issueForm.action.reason);
console.log(issueForm.fields["terms.interestRate"].source);               // request.payload.interestRate
console.log(issueForm.fields["terms.finalRedemptionPercentage"].source);  // field.default

// Call only when the issuer chooses an option from issueForm.quoteSelection.options.
async function applyReviewedQuote(option) {
    const form = await loadProductForm({ ...issue, selectedQuote: option.reference });
    console.log(form.quoteSelection.status, form.quoteSelection.reason);
    return form;
}
```

The six stored buyer inputs carry no quote identity. An issuance form with a
`requestId` requires the issuer's explicit selection even for a single quote.
Suppose the buyer requested a 3.50% coupon on a EUR indication and the desk
subsequently switched to a USD quote offering 95% redemption. The issuer sees
the requested 3.50%, a 100% redemption with source `field.default`, and the
USD option marked `currencyStatus: "mismatch"`. Selecting a matching EUR quote
can supply the redemption percentage while preserving the buyer's coupon.

For a new request or direct issuance, a single compatible quote can supply values
automatically when the settlement currency matches. With several active quotes,
show `quoteSelection.options` for selection. For every explicit choice, pass
the displayed `option.reference` as `selectedQuote`. A `symbolId` alone only
looks up the symbol and leaves the fields open for selection or manual entry.

Each option exposes `dayCountConvention`, `dayCountMatches`, `currencyStatus`
(`match`, `mismatch`, `unchecked`) and `nominalStatus` (`within`, `outside`,
`unchecked`). A currency or day-count mismatch excludes that quote's suggestions.
If the comparison currency is unknown, the client requires an explicit selection
and shows the currency check as `unchecked`. The client checks the nominal band
when it has both a comparable amount and matching currencies. For an existing
request it reads the nominal from the schema's `quoteContext.requestNominal`.
Pass an explicit `nominal` when reviewing an edited amount. The form returns the
comparison inputs in `quoteSelection.settlementCurrency` and `quoteSelection.nominal`.
An out-of-band
amount produces a warning and the buyer can still request different terms.

Persist `option.reference` when the user confirms a selection. It identifies the
desk, definition and revision, indication contract and ID, symbol ID, block number
and hash, and a hash of the full quote tuple. Sources implementing `IQuoteVersion`
also supply `quoteVersion`, which changes even on identical republication.
On reload, the client checks the original block hash and verifies that the desk
offered the selected quote for that definition revision at that height. It compares
the active quote's content and, when available, publication version at both the
original and current height. A switch of indication with the same symbol or an
update to its terms makes the previous selection stale. Rechecking an older
selection requires a provider that can read contract state at that height.
On sources that expose only `IActiveQuotes`, identical republications have the
same content hash.

Use `quoteSelection.status`, `reason` and `explicitlyRequested` for feedback.
For example, `unsupported` means the desk's indication lacks the optional reader,
`unavailable` can identify a missing symbol, and `stale` calls for a new selection.
The remaining declared sources still populate the form. A failed RPC or contract
read rejects the load so the application can report the failure.

### Units and field provenance

Both quote prices are percentages of nominal with eight decimal places.
Par is `10_000_000_000` for `issuePriceE8` or `redemptionValueE8`, and
`1_000_000` in the bond's four-decimal percentage fields. A quote of 99.50%
converts from `9_950_000_000` to `995_000`. A source storing fractions of par
must convert its E8 fraction to an E8 percentage by multiplying by 100.
`couponRateBps` uses basis points. Both nominal bounds are inclusive amounts in
the quote currency, scaled by 10⁸. Zero leaves that side of the band open.
[Quote interface](../../base/productIndications/IActiveQuotes.sol)

The bond schema gives priority to the stored request, then the selected quote
for fields declaring that source, followed by `field.default` and
`typeDefaults.<typeRef>`. Each field carries its `value` and `source`.
Request and quote suggestions also include `requestReference` or `quoteReference`,
respectively. A quote price of `9_950_000_001` exceeds the bond's precision.
The field returns `value: null`, the quote source and an `issue` for manual entry.

| Field | Initial value |
| --- | --- |
| Buyer at issuance | The requester recorded by the recipient desk. |
| Annual rate | The requested rate, or the quote's coupon rate. A quote of 350 basis points gives `35000` in the bond's four-decimal percentage units, displayed as 3.5000%. |
| Issue price | The requested price, the eight-decimal quote converted to the bond's four-decimal percentage units, or par (`1000000`). |
| Final redemption | The selected quote's `redemptionValueE8`, or par from `field.default`. |
| Coupon frequency | The requested frequency, or the product's default of `2` for the `couponsPerYear` glossary type. |
| Aggregate nominal and denomination | The request can supply the nominal. The issuer enters the denomination. |

Integer defaults in JSON are decimal strings in raw ABI units, preserving `uint256`
precision. All proposed inputs are editable. A quote supplies published numbers,
the issuer chooses the final terms, and only the later ERC-6123 exchange establishes agreement.

### Action availability and submission

Read `definitionStatus` and `offeringStatus` together with `action.kind`,
`action.status`, `action.reason` and `action.checks`. Apply the table to both
statuses. Both checks and the participants' eligibility checks must pass.
Only definitions can be archived.

| Definition or offering | New request (`tradeRequest`) | Direct issue (`directCreation`) | Issue for request (`createForRequest`) |
| --- | --- | --- | --- |
| `Active` | Available | Available | Active request at the same desk for this revision |
| `Suspended` | Blocked | Blocked | Active request at the same desk for this revision |
| `Unknown`, `Retired`, `Archived` | Blocked | Blocked | Blocked |

`actingParticipant` identifies the buyer on a request form. The buyer and issuer
must be distinct active participants, and the issuer's offering must whitelist the
buyer. A buyer with zero programs can call `createTradeRequest` on the issuer's
program directly. The form exposes the offering's `currentLegalDocument`.
The issuer's program rechecks requesters at fulfillment. The bond checks the
actual buyer named in the deployment payload. Missing participant information gives an `unchecked` check. A known
failure takes precedence and yields `blocked`. Blocked forms can still be viewed.
The contracts enforce the execution-time rules, including operator authority.
A suspended offering permits the issuer to finish a sale on an existing bond.
A retired offering blocks new and replacement offers. Pending offers may still
be confirmed or cancelled, and delivery, coupons and redemption remain available.

`blockTag` in the result is the mined block number used for the current form and
`blockHash` is the hash observed for it. Reading by number gives a common height.
To guarantee a single block across a reorganization, use hash-pinned reads or an
appropriate consistency check. A historical view describes availability at that height.

For code lists, show the glossary options selected by the field's `allowedValues`.
This bond accepts 1, 2, 4 or 12 coupon periods per year. Its day count is fixed
to `ICMA_ACT/ACT` in `fixedConventions`. Only fields in `abiInputs` go into
the payload. Once form values have been converted to their ABI units, an ethers
client can submit them directly.

```js
const payload = AbiCoder.defaultAbiCoder().encode(issueForm.schema.abiInputs, [{ terms, couponPeriods }]);
await issuerDesk.createProductForRequests([requestId], payload);
```

For direct issuance load `kind: "deployment"` without a `requestId`, then call
`issuerDesk.createProduct(definitionId, version, payload)`. The generic request
decoder expects the six-field request schema for the selected revision. A desk
that holds an earlier request with a full deployment payload can still call
`createProductForRequests` with the final payload prepared separately.

To enable generic rendering, publish the [parameter glossary](../../resources/deployment/parameter-glossary.xml)
once per chain and glossary version using the [publication helper](../../resources/deployment/publish.js).
Deploy `FixedRateBondSchemas(glossaryAddress)`. It checks finalization, type,
media type and the expected hash of the UTF-8 XML with LF line endings, and
returns the address and hash alongside its ABI inputs. Multiple bond factories
can reuse one deployed schema provider.
The glossary includes numeric scales, dates, identifier formats and code lists
for schedules, interest and settlement. Each product schema selects its applicable subset.
Deploy the factory with `(registry, payment, assetToken, schemaProvider)`. The last
argument accepts the zero address. In that case `loadProductForm` reports
`NO_PRODUCT_FORM_SCHEMA` and an application with a product-specific encoder can
submit request and issuance payloads directly. The provider address is immutable.
Publish a new definition revision referencing a new factory to select a different provider.
The [integration test](../../test/FixedRateBondDeploymentSchemaTest.js)
discovers the schema provider and shared glossary, then issues and verifies a bond.

## Lifecycle

1. The administrator publishes the bond factory and ERC-8100 XML template as a
   product definition. The issuer calls `participants.createProgram(registry.target)`,
   publishes or reuses a finalized legal XSLT resource, and uses `setOffering` and
   `setOfferingParticipant` to offer the revision to the buyer. The buyer sends a
   nonbinding request to that program. The issuer fulfills it through the factory,
   and the payment operator authorizes the new bond in the adapter.
2. The issuer calls ERC-6123 `inceptTrade(issuer, buyer, tradeData, position, paymentAmount, initialSettlementData)`.
   Its application prepares `tradeData` as a lowercase hex string encoding
   `abi.encode(legalDocumentationAddress, agreementHash)`. On first offer the bond
   checks the buyer's eligibility and pins the offering's current legal resource
   address and hash. The issuer
   offers the negative aggregate nominal position and positive issue-price payment.
   The buyer reads the legal documentation and verifies the agreement hash against
   the bond economics, documentation content hash, asset token and payment contract. To accept,
   the buyer calls `confirmTrade` with the generated trade ID and all six original
   fields from `TradeIncepted`. Confirmation enables delivery of the existing asset.
3. The issuer approves the asset escrow. The buyer incepts delivery and a matching
   payment. The operator commits two outcome hashes; the bond checks the payment
   context and locks the asset. Success moves cash and asset units atomically.
   Failure returns the units without paying cash. Missing balances or allowances
   leave the attempt recoverable once the participant supplies them.
4. On a coupon payment date, the buyer calls `payCoupon`. The issuer approves that
   payment and the operator completes and settles it. The bond calculates the
   ACT/ACT ICMA coupon per denomination, including any short first period.
   It rounds half-up to the nearest minor currency unit, then multiplies by
   the number of units.
5. At maturity, the issuer requests redemption through `requestTradeTermination`,
   offering the negative redemption amount from the issuer's perspective. The buyer
   accepts through `confirmTradeTermination`, repeating the trade identifier,
   requesting issuer, same negative amount, and identical terms. Settlement returns the asset units to the
   issuer against the redemption payment. The existing token supply remains unchanged.

The four agreement states remain separate from `positionState`, which tracks
delivery, the redemption proposal, authorization to return the units, and repayment.
`tradeId()` exposes the first trade ID, derived from the bond address, even
before inception. To revise an offer, the issuer calls `cancelTrade` with the
pending trade ID and all six inception fields. After `TradeCanceled`, the issuer
can submit another `inceptTrade` on the same bond with the documentation address
fixed by its first successful offer. Using a different resource requires a new
bond. Each new `TradeIncepted` event supplies a fresh ID even when all offer
fields are identical. The buyer confirms the pending offer, and maturity
repayment uses the confirmed trade ID.
The requesting issuer can cancel an unmatched redemption proposal or an accepted
proposal before an asset attempt is active; a later request starts a new proposal.

All six ERC-6123 trade methods allow a participant's authorized operator to submit
the action. A participant calls `setTradeOperator(operator, true)` on this bond to
grant that authority and uses `false` to revoke it. Inception and cancellation
require issuer authority. Confirmation requires buyer authority. Termination
requests and cancellations require the requesting issuer's authority, while
termination confirmation requires buyer authority. Events identify those economic
participants, and all transfers continue between their stored wallets. Token
allowances and the payment adapter's operator role do not grant trade authority.

These approvals cover the bond's trade methods. Asset settlement, payment and
coupon calls retain their own participant and callback authorization rules.

## Components and scope

| Component | Local behavior |
| --- | --- |
| [FixedRateBondFactory](FixedRateBondFactory.sol) | Creates bonds with the designated settlement modules and exposes the optional schema provider address |
| [FixedRateBondSchemas](FixedRateBondSchemas.sol) | Describes request and issuance inputs, publishes prefill sources and pins the glossary |
| [FixedRateBondSpec](FixedRateBondSpec.sol) | Defines the ABI types and product conventions, validates monetary terms, issuance dates and coupon periods |
| [FixedRateBondCreator](FixedRateBondCreator.sol) | Creates a bond in the factory's execution context |
| [FixedRateBond](FixedRateBond.sol) | Stores validated terms and schedule, commits the economic terms hash, manages the trade, calculates amounts due and exposes document views |
| [FixedRateBondCouponSettlement](FixedRateBondCouponSettlement.sol) | Requests coupon payments, records callback commitments and settles successful or failed payments |
| [CouponMath](../../base/products/CouponMath.sol) | Pure ACT/ACT ICMA for a single reference period, ACT/360 and ACT/365 Fixed coupon calculations, reusable across products |
| `ParticipantRegistry` | Shared participant onboarding, active status and program directory |
| `TradeableProductProgram` | Publishes the issuer's offerings and legal resources, checks counterparties and handles requests |
| `BondSettlementModules` | Immutable factory-selected asset and payment configuration |
| `DemoToken` | Ordinary integer ERC-20 test balances, allocated once at construction |
| `DemoPayment` | Explicit payer approval, operator-supplied outcome commitments and local cash transfers |
| `DemoAssetLocking` | Generated-key escrow, payment-context checks, delivery, cancellation and retry |
| `DemoInterfaces` | Narrow payment callback and context declarations |

Deploy `ProductLib`, `FixedRateBondSpec` and `FixedRateBondCouponSettlement`.
Link those three addresses into `FixedRateBondCreator`, which contains the
bond creation code. Deploy the creator and link its address into the factory.
The factory is the deployer recorded by each new bond. Factories using the same
implementation can reuse the deployed libraries and creator on that chain.

Deploy `FixedRateBondSpec` and `FixedRateBondCreator` from the same build so
issuance checks and payments apply the same coupon rounding rule.
Each bond constructor calls the linked `FixedRateBondSpec.validate` once to
check its terms and schedule. The largest aggregate coupon must fit the
payment adapter's positive `int256` range. Only the first period can be short,
so checking the final coupon covers the entire schedule. For later coupon queries and payments, the bond
uses the `CouponMath.amountPerUnit` code compiled into its own bytecode. It
multiplies the rounded coupon per denomination by the number of units to obtain
the amount due for payment.

The example has no token-creation or retirement service, securities-identifier
allocation, account-resolution or delegated-account integration. Participants
use their own wallets. It models one bilateral position, not a transferable
holder register or a securities administration service.

The payment adapter is a local demonstration. Its operator controls product
authorization and payment outcomes and must keep outcome preimages private.
It provides no encrypted oracle service, bank settlement or cross-chain finality.
Use ordinary ERC-20 tokens with the documented integer-unit convention;
transfer-tax or rebasing assets are outside this example's scope.

Only the configured payment adapter can submit outcome keys to the bond. This
ensures a visible key cannot release an asset or discharge a coupon before the
local cash transfer. Each coupon retains the single-attempt behavior: cancellation
marks it `Failed` and does not permit another request. Asset settlement supports
fresh attempts after cancellation or failure.

Existing SPDX identifiers and source notices on the retained bond, library and
factory remain applicable. The `demo/` adapters and walkthrough tests are local
integration code.
