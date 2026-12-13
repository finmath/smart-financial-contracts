# Smart Product Framework

This directory contains the Smart Product Framework and demo implementations
originally distributed through the ERC-8100 repository
(`representable-contract-state`). The maintained core includes product definitions,
factories, participant approval, indications, XML representation and settlement helpers.
The original bond and interest-rate-swap demos and the FX Spot Trade demo have
separate Foundry projects.
The maintained [fixed-rate bond example](contracts/examples/fixedRateBond/README.md)
runs with the core Hardhat tests and uses an existing ERC-20 asset and a local
payment adapter for delivery, coupon payments and redemption between participant wallets.
The [framework FX example](contracts/examples/fxSpotTrade/README.md) creates reusable
bilateral instances and settles both token legs through the factory's PvP router.
Its [Java walkthrough](contracts/examples/fxSpotTrade/README.md#run-the-java-walkthrough)
deploys the framework, funds two wallets and settles a requested FX trade on a local chain.

## Components and interfaces

[![Participants, trading programs and product definitions for fixed-rate bonds and FX spot trades](doc/smart-product-framework.png)](doc/smart-product-framework.png)

An active participant can run several programs or request trades directly.
Each program publishes its offerings and stores its incoming requests. Several
requests for the same definition revision can be fulfilled by one product instance.

Each definition revision pairs a factory with a finalized ERC-8100 XML template.
Bonds and FX instances pin that template at deployment and the offering's legal
document at their first successful inception. [PlantUML source](doc/smart-product-framework.puml) · [Design notes](doc/trading-programs.md)

## Build and test

Use Node.js 22.13 or later for the core package. Run each command block below from
the repository root:

```sh
cd solidity/framework
npm ci
npm run build
npm test
```

The lockfile pins dependencies. Hardhat downloads the Solidity compilers on the
first build. Tests use an isolated chain with normal deployment-size limits and
require no RPC endpoint, wallet or deployment configuration.

The fixed-rate bond imports `ISDCTrade` through the local `@finmath.net/sdc`
dependency at [`../ercs/erc-6123/`](../ercs/erc-6123/README.md). Interface changes
there are therefore checked by the framework build and lifecycle tests.

Run the original product demos with Node.js and Foundry:

```sh
cd solidity/examples/erc8100-products
npm ci
forge test
```

The independent [FX Spot Trade demo](../examples/fx-spot-trade/README.md) needs Foundry:

```sh
cd solidity/examples/fx-spot-trade
forge test
```

The example guides describe the product lifecycles and ERC-8100 representation.
Their existing source copies in `representable-contract-state` remain available.

## Contents

| Location | Purpose |
| --- | --- |
| `contracts/smartProductFramework/` | Product definitions, factories, participant registry, trading programs and indications |
| `contracts/erc8100/` | Representable-state interfaces and text resources |
| `contracts/dvp/` | Settlement and decryption helpers |
| [`contracts/examples/fixedRateBond/`](contracts/examples/fixedRateBond/README.md) | Fixed-rate bond issuance rules, factory, bond and coupon settlement with local demo adapters |
| [`contracts/examples/fxSpotTrade/`](contracts/examples/fxSpotTrade/README.md) | FX instance creation, per-offering admission and bilateral ERC-20 settlement |
| `contracts/mocks/`, `test/` | Core framework, representation and settlement regression tests |
| [`../examples/erc8100-products/`](../examples/erc8100-products/README.md) | Original bond and interest-rate-swap framework demos, with their own dependencies and tests |
| [`../examples/fx-spot-trade/`](../examples/fx-spot-trade/README.md) | FX Spot Trade contracts, tests and renderer walkthrough |
| `../origins/representable-contract-state/` | Original extracted source history and reference material |
| `../origins/product-framework/` | Retained source license |

The original product demos use their original framework interfaces and an isolated
OpenZeppelin dependency. They are tested separately from the maintained core package.
The general ERC-8100 renderer remains a separate project and service.

Text-resource `ChunkAppended` events index the sender, storage pointer and chunk
index for log filtering. The chunk length is in the event data. Event decoders
must use the ABI of the deployed resource.

## Trading between parties

Deploy `ParticipantRegistry(admin)`, then `ProductDefinitionRegistry(participantRegistryAddress)`.
The catalog follows `ParticipantRegistry.owner()`. The admin onboards participants
and publishes versioned pairs of product factories and finalized XML templates.
The admin can run both registries without joining as a trading party.

An active participant calls `participantRegistry.createProgram(productRegistryAddress)`.
The registry deploys a `TradeableProductProgram` and records its controller.
Use `activeProgramsOf(participant)` to discover programs and
`isActiveProgram(program, productRegistryAddress)` to check the selected catalog.
The participant can call `setProgramActive(program, false)` to deactivate a
program and `program.setOperator(application, true)` to delegate trading actions.

The provider publishes a revision with `program.setOffering(id, version, legalDocument)`.
It can publish its own legal XSLT as a finalized `TextResource` or reuse one.
Call `program.setOfferingParticipant(id, version, buyer, true)` to admit a buyer.
Browse with `offeringCount()`, `offeringRevisions(index)`, and `offerings(id, version)`.

Each provider can publish an indication for a definition revision with
`providerDesk.setProductIndication(id, version, indicationAddress, indicationId)`.
The source can be the provider's own curve or one it selects from a third party.
The desk checks the source category against the definition's factory. Buyers can
compare providers by calling `productIndicationOfDefinition(id)` on their respective desks.
A new definition revision requires the provider to assign the indication again.
`clearProductIndication(id)` withdraws only that desk's assignment.

For generic forms, read the factory from `registry.getProductDefinition(id)`.
A factory can expose the optional ERC-165 capability `IProductSchemaSource`.
Its `schemaProvider()` points to an `IProductSchemas` contract with two JSON
descriptors. `tradeRequestSchema()` describes the buyer's request and
`deploymentSchema()` describes the product creation inputs. Both give ordered
`abiInputs` and field metadata. A product-specific client can encode the
request or deployment payload directly, including for factories without a provider.

Pass the provider's trading address as `recipientDesk` to discover its current
indication. A compatible third-party indication can be assigned even if it lacks
the optional `IActiveQuotes` read interface. In that case the form reports
`quoteSelection.status === "unsupported"` and can still use request values,
defaults and manual inputs. RPC and contract read failures propagate to the caller.

A deployment form with a `requestId` starts with the stored buyer inputs and the
declared defaults. To use a current quote, the provider reviews an option and passes
its complete `reference` as `selectedQuote`, including when there is just one
option. The form returns the source of each suggested value, the
`definitionStatus`, and the availability and reason for the requested `action`.
Form fields and action availability use one mined block height. Replaying a saved
quote also reads its original height to verify the publication and the desk's
assignment. Guaranteeing a single-block snapshot during a chain reorganization
requires hash-pinned reads or an equivalent consistency check.
See the [form client](client/productForm.js) and
[bond examples](contracts/examples/fixedRateBond/README.md#trade-request-and-issuance-forms).

### Bond creation and agreement

1. Read the current revision using `registry.productDefinitionState(id).version`.
   The buyer can call `createTradeRequest(id, version, requestPayload)` directly on
   the issuer's program, using the request schema to encode the six bond inputs.
   A buyer with a program can also call its `sendTradeRequest` method. Both routes
   record the same participant as requester.
2. Read the request ID from `TradeRequested` on the issuer's program.
   That contract holds the request and exposes `tradeRequestState(requestId)`
   and `getActiveTradeRequests(id)`. The buyer may withdraw it and the issuer
   may reject it. A new definition revision or retirement expires open requests.
   Suspension pauses new requests while allowing existing requests to be fulfilled.
3. The issuer calls `createProductForRequests(requestIds, productPayload)` on its
   own program. Each requester must still be eligible for the offering.
   The product registry deploys through the anchored factory and registers the
   product. A provider can also create a product directly from an active definition through
   its program's `createProduct(id, version, productPayload)`. A fulfilled
   request points to this instance. A newly created bond is still `Inactive`.
4. The issuer makes an offer through the bond's ERC-6123 `inceptTrade` method.
   Its `tradeData` contains the address of the finalized legal documentation
   and the agreement hash. The buyer reviews the text and economics, then calls `confirmTrade` with
   the generated trade ID and all six original inception fields. Confirmation
   fixes the agreement and enables delivery.

Use `registry.isRegisteredProduct(product)` to verify provenance. Index program events for request history and registry events for definitions and product creation (`ProductCreated`).
The active-request getter returns the entire set for a definition and recipient.
For large inboxes, index the events and check the current definition revision and status.
Deployments using the earlier registry keep their original addresses and state.
For a new deployment, discover programs through its participant registry and read
each request at its recipient program.

### Legal documentation for a product instance

The issuer selects the finalized legal `TextResource` on the program offering.
Updating that selection affects bonds which have yet to make their first successful offer.
The first successful `inceptTrade` records that resource's address and content
hash for the lifetime of the product. Several products can reuse the
same resource. The text is publicly readable on a public chain.

Applications can read the resource address from `legalDocumentation()`, its
recorded hash from `legalDocumentationHash()` and its URI from
`legalDocumentationURI()`. To verify the text, read the resource's `content()`,
compute Keccak-256 over those exact bytes and compare it with the recorded hash.

For fixed-rate bonds, the issuer's application prepares the agreement hash as
`keccak256(abi.encode(economicTermsHash, legalDocumentationHash, assetToken, paymentContract))`,
using the finalized resource's content hash for `legalDocumentationHash`. It
encodes the resource address and agreement hash together as `tradeData`. In ethers, use
`AbiCoder.defaultAbiCoder().encode(["address", "bytes32"], [legalDocumentationAddress, agreementHash])`.
The issuer supplies the negative aggregate nominal position and the positive
issue-price payment. `TradeIncepted` emits the generated trade ID and the original
fields, including the initial settlement data.

To revise a pending offer, the issuer first calls `cancelTrade` with its ID and
exact inception fields. Once the cancellation succeeds, the issuer can call
`inceptTrade` again on the same bond using the exact same legal documentation
address. Each new offer receives a fresh ID. A different legal documentation
resource requires a new product instance. The issuer can authorize
a bond operator to offer or withdraw, and the buyer can authorize one to confirm.

Before the first successful offer the product reports a zero resource address
and hash. From that offer onward, its XML contains one `LegalDocumentation`
element with the resource URI in `href` and the content hash in `integrity`.
See the [v2 product XML envelope](resources/smart-financial-product-envelope-v2.xsd).

## Migrating from PR #156

Deploy the updated participant registry and product catalog, link the factories
to the new catalog, then publish the definitions and configure new programs.
Existing products and requests keep their original addresses and ABIs.

| PR #156 | Current API |
| --- | --- |
| `issueProduct` on the program and catalog | `createProduct` |
| `issueProductForRequests` on the program | `createProductForRequests` |
| Registry event `ProductIssued` | `ProductCreated` |
| Product getter and deployment field `issuingProgram` | `originatingProgram` |
| Form actions `directIssue` and `issueForRequest` | `directCreation` and `createForRequest` |

Refresh client ABIs, named tuple fields and event filters together. The factory's
`deployProduct` tuple types and ERC-165 ID are unchanged.

## History and licensing

The integration retained the 98 original ERC-8100 framework commits by Christian
Fries (`cfries`) and Raphael Prandtl (`RKP1101`), including the framework branch,
with their history and author dates. Subsequent integration changes were
consolidated into one commit.

Preserve individual SPDX identifiers and license notices. Source licenses and
notices are retained under [`../origins/`](../origins/); dependency licenses remain applicable.
The private npm package metadata does not replace individual file licenses.
