# Trading programs in the Smart Product Framework

## Trading programs and offerings

[Framework UML diagram](smart-product-framework-attributes-target.png) · [PlantUML source](smart-product-framework-attributes-target.puml) · [PR #155 baseline](smart-product-framework-attributes-pr155.png)

- `ProductTermsIndications` bleibt ein Info-Service für unverbindliche Konditionen. Ein Klick auf eine Indikation kann das Anfrageformular in der GUI vorbelegen.
- **RENAME** `CurveIndications` → `ProductTermsIndications`.
- **RENAME** `Client` → `Participant`. A participant can offer products or request a trade. In FX, either party can initiate.
- A `Program` groups a participant’s offerings. Each `ProductOffering` refers to one product definition revision.
- **RENAME** `TradingContract` → `TradeableProductProgram` (one deployed program).
- The framework admin can run the shared registries without trading. For each offering, the participant publishes its own legal XSLT `TextResource` or reuses a finalized one.

**ParticipantRegistry**

For each participant

- participant address (e.g. an EOA)
- participant data and active status
- active programs (zero or more). `activeProgramsOf(participant)` lists them. `participantOfProgram(program)` identifies their controller.
- an active participant calls `ParticipantRegistry.createProgram(productRegistry)` to deploy and register a program it controls.

**TradeableProductProgram**

A published program has

- a whitelist of participants per offering. The `ParticipantRegistry` supplies active status. The program checks eligibility for the offering at request and fulfillment.
- a list of offered product definitions from the shared `ProductDefinitionRegistry`
- a reference to the current legal `TextResource` per offering. The same bond definition can be offered with updated documents. Each bond pins the address and hash at its first successful offer.
- an optional indication contract and indication ID per offering

Participants can browse programs, terms and indications. An active, whitelisted participant can request a trade with no program or offering of its own.

Requests are non-binding. A program can group several requests for the same definition revision into one issuance. For FX, all must come from the counterparty named in that issuance.

**ProductDefinitionRegistry**

- a shared list of versioned product definitions, each revision pointing to a deployed factory and its ERC-8100 XML terms template

**ProductFactory**

- deploys a tradable product, e.g.
  - a fixed-rate bond
  - an [FX spot trade](../contracts/examples/fxSpotTrade/README.md). One program issues a reusable instance for two parties. Either can initiate each exchange and the other confirms.

## Suggested amendments

These notes record the design discussion against PR #155. Each **[+]** marks a suggestion from Codex.

- **[+] TradingContractFactory.** Move its directory into the proposed `ParticipantRegistry`. Let each participant authorize and deactivate multiple programs, and let anyone look up the controlling participant and active status of a program address. Each `TradingContract` remains independently addressable. When a program requests issuance, `ProductDefinitionRegistry` checks that directory before attributing the product to its provider.
- **[+] Product definitions and templates.** Keep one shared catalog of named, versioned definitions. Each revision identifies a deployed factory and the exact ERC-8100 terms template. Two programs can offer the same revision, and one factory can serve several templates. A program can advertise the current legal document for its offering. The issued bond pins the document used for its actual offer.
- **[+] Curve indications.** Let the GUI use a selected quote to prefill the buyer's request, collect any missing inputs, and send it to the selected program. At issuance the provider prepares a separate deployment payload. RKP1101’s PR #155 supplies the desk-specific indications and form helpers for both steps. [PR #155](https://github.com/finmath/smart-financial-contracts/pull/155)
- **[+] Bilateral trading and FX.** Keep requests non-binding. A program can collect requests for the same definition revision and apply its own threshold or allocation rules before issuance. In FX, either participant can request an offer from the other's program.
- **[+] Future order book.** Keep direct requests as the initial workflow. A later shared order book could match orders across programs once participants authorize executable terms such as instrument, side, quantity and limit price.

### [+] Naming the program and its offerings

The names are under discussion. For the proposed model, use **participant**
for a registered party. Requester and provider are roles a participant takes in
a particular interaction. Either FX counterparty can request the next trade.

| Proposed name | What one instance represents |
| --- | --- |
| `ParticipantRegistry` | The shared directory of participants and their zero or more active program addresses. A client application can follow those addresses to discover what a participant offers. |
| `TradeableProductProgram` | One participant-controlled contract that publishes offerings, receives requests and can initiate issuance. The singular fits one deployed program. `TradeableProducts` reads like the list a user browses, and `TradeableProductPrograms` like the list of programs in the directory. |
| `ProductOffering` | A participant making one product definition revision available through a particular program. The entry points to the applicable legal document and can reference an indication. Two participants can offer the same definition on different terms. |

**[+] Legal documentation.** Keep the text in its finalized `TextResource`.
Publish the current resource address on the offering so a requester can read it
before contacting the provider. When the provider makes a concrete bond offer,
bind the chosen resource address and content hash to that bond. Updating the
catalog entry then affects future offers while the original agreement remains
verifiable. The shared definition still supplies the XML terms template.
[Bond offer and agreement hash](../contracts/examples/fixedRateBond/FixedRateBond.sol) · [Document binding](../contracts/smartProductFramework/products/AbstractProduct.sol)

**[+] Request-only participants.** An eligible participant with zero offerings
and zero programs should be able to request a trade directly from a provider's
program. On PR #155, publishing an indication is optional, but even a direct
requester must own a registered trading contract. Supporting the proposed path
requires the receiving program to recognize a directly calling participant via
the registry and retain the ownership lookup for calls from authorized programs.
The form client's requester check also needs to allow an empty program list.
[Request and withdrawal logic](https://github.com/finmath/smart-financial-contracts/blob/472e6e96a61ecda2b81d084bc42b234c39421514/solidity/framework/contracts/smartProductFramework/trading/TradingContract.sol#L240-L245) · [Form eligibility check](https://github.com/finmath/smart-financial-contracts/blob/472e6e96a61ecda2b81d084bc42b234c39421514/solidity/framework/client/productFormAction.js#L42-L64)

### [+] Eligibility for an offering

Keep participant identity, active status and program ownership in the proposed
`ParticipantRegistry`. Let the receiving trading program decide which active
participants it will trade with for each offering. For example, Alice can be
active in the registry and eligible for Bank A's bond offering while Bank B
declines her request for the same definition. Alice can be a requester with
zero offerings of her own.

In PR #155, `ClientRegistry.isEligibleClient(participant, definitionId)` receives
no program or offering identifier. Its default implementation admits every
active client for every definition. The program checks registry
status and its own counterparty policy when accepting a request, then rechecks
both when fulfilling it. For direct issuance, apply the same policy to the
actual counterparty when identified. The shared registry still verifies the
issuing program and provider, and each product enforces any conditions common
to all trades in that product. For an issued bond, the issuer's concrete offer
is an existing point where the buyer is known and checked.
[PR #155 eligibility rule](https://github.com/finmath/smart-financial-contracts/blob/472e6e96a61ecda2b81d084bc42b234c39421514/solidity/framework/contracts/smartProductFramework/clientRegistry/ClientRegistry.sol) · [Request handling](../contracts/smartProductFramework/trading/TradeableProductProgram.sol) · [Issuance](../contracts/smartProductFramework/productDefinitionRegistry/ProductDefinitionRegistry.sol) · [Bond offer](../contracts/examples/fixedRateBond/FixedRateBond.sol)

## Codex review of PR #155

The `automatic-product-payload-encoding` branch at `472e6e96a` implements two
parts of the program proposal. The comparison with `main` below uses a separate
revision. [PR #155](https://github.com/finmath/smart-financial-contracts/pull/155)

Compare the key attributes diagrams for [main before PR #155](smart-product-framework-attributes.png)
and [PR #155](smart-product-framework-attributes-pr155.png). Purple links in
the PR diagram show the desk's indication assignment and the factory's optional
schema provider with its parameter glossary. [PR diagram source](smart-product-framework-attributes-pr155.puml)

Earlier diagrams for main include the [attribute view (SVG)](smart-product-framework-attributes.svg) · [attribute source](smart-product-framework-attributes.puml) · [components and interfaces](smart-product-framework-components.svg) · [component source](smart-product-framework-components.puml).

| Design question | What the branch implements |
| --- | --- |
| Can two dealers quote the same definition independently? | Yes. Indication assignment moves from the shared registry to each provider's `TradingContract`. Each desk can select one indication contract and ID for the current definition revision. A new revision requires a fresh assignment. A request can still be made without an indication. [Desk implementation](https://github.com/finmath/smart-financial-contracts/blob/472e6e96a61ecda2b81d084bc42b234c39421514/solidity/framework/contracts/smartProductFramework/trading/TradingContract.sol#L94-L158) |
| What can a click on an indication prepare? | The optional factory schema provider describes the buyer's request and the issuer's deployment inputs separately. A JavaScript client can use the selected desk's quote to prefill fields, show editable values and use the schema to encode a payload. The bond request stores six economic inputs. It carries no quote ID, and the issuer explicitly selects a quote to apply to an existing request. The branch supplies the form logic for a GUI. [Bond form example](https://github.com/finmath/smart-financial-contracts/blob/472e6e96a61ecda2b81d084bc42b234c39421514/solidity/framework/contracts/examples/fixedRateBond/README.md#trade-request-and-issuance-forms) |
| Does it support several programs per participant? | The directory and form client still assume one trading contract per participant per registry. For multiple programs, the client would need to retain the selected desk address and verify its controlling participant. A per-program whitelist, an explicit catalog of offered definitions, current legal documents and order matching remain open. [Directory](https://github.com/finmath/smart-financial-contracts/blob/472e6e96a61ecda2b81d084bc42b234c39421514/solidity/framework/contracts/smartProductFramework/trading/TradingContractFactory.sol) · [Form eligibility checks](https://github.com/finmath/smart-financial-contracts/blob/472e6e96a61ecda2b81d084bc42b234c39421514/solidity/framework/client/productFormAction.js) |

**[+] Design implication.** Keep the branch's per-program indication assignment
and separate request and deployment schemas when extending program registration.
A dealer can use both for bilateral requests. A future order book needs
the parties' authorization for a fill at a given price and quantity.

## Comparison with main before PR #155

At framework revision `10c495b86`, the shared catalog and bilateral issuance already work. The largest change is
turning a participant's single trading address into **several discoverable
programs, each with its own offerings and counterparty policy**.

| Area | Behavior on main | Codex assessment |
| --- | --- | --- |
| Client identity and programs | `ClientRegistry` records address, status, timestamps, LEI and BIC. Registration accepts an address without an EOA check. A separate directory creates one trading contract per active client per registry. It supports lookup in both directions and emits a creation event. [Client registry](https://github.com/finmath/smart-financial-contracts/blob/10c495b869f530d94a2a798445c7270a793de428/solidity/framework/contracts/smartProductFramework/clientRegistry/ClientRegistry.sol) · [Directory](https://github.com/finmath/smart-financial-contracts/blob/10c495b869f530d94a2a798445c7270a793de428/solidity/framework/contracts/smartProductFramework/trading/TradingContractFactory.sol) | Identity exists. The proposed registry needs a discoverable list of programs per client, with program-level activation and deactivation. |
| Program admission and offerings | A recipient accepts requests for active definition revisions after checking both parties through `isEligibleClient`. The default policy admits active clients for every definition. The program's `isOperator` mapping delegates authority to act for its owner. [Trading contract](https://github.com/finmath/smart-financial-contracts/blob/10c495b869f530d94a2a798445c7270a793de428/solidity/framework/contracts/smartProductFramework/trading/TradingContract.sol) | Add the program's offered definitions and counterparty whitelist, expose them for browsing, and apply them when accepting a request. Operator delegation serves a different purpose. |
| Legal documents | A definition revision pins a finalized XML terms template. A fixed-rate bond binds its legal document and hash at the first successful offer and retains them for its lifetime. [Product definition](https://github.com/finmath/smart-financial-contracts/blob/10c495b869f530d94a2a798445c7270a793de428/solidity/framework/contracts/smartProductFramework/productDefinitionRegistry/IProductDefinitionRegistry.sol) · [Bond offer](https://github.com/finmath/smart-financial-contracts/blob/10c495b869f530d94a2a798445c7270a793de428/solidity/framework/contracts/examples/fixedRateBond/FixedRateBond.sol) · [Document binding](https://github.com/finmath/smart-financial-contracts/blob/10c495b869f530d94a2a798445c7270a793de428/solidity/framework/contracts/smartProductFramework/products/AbstractProduct.sol) | A program could publish the current legal document for each offering before issuance. The bond can continue to pin the document used for its actual offer. |
| Indications and GUI routing | The registry can assign one optional indication contract and indication ID per **shared definition**. Curves expose quote data such as coupon, maturity and issue price. Requests and issuance can proceed without an assigned quote. The bond factory reads an indication category when the factory is constructed. [Registry assignment](https://github.com/finmath/smart-financial-contracts/blob/10c495b869f530d94a2a798445c7270a793de428/solidity/framework/contracts/smartProductFramework/productDefinitionRegistry/ProductDefinitionRegistry.sol) · [Curve quotes](https://github.com/finmath/smart-financial-contracts/blob/10c495b869f530d94a2a798445c7270a793de428/solidity/framework/contracts/smartProductFramework/productIndications/bondIndications/CurveIndications.sol) · [Bond factory](https://github.com/finmath/smart-financial-contracts/blob/10c495b869f530d94a2a798445c7270a793de428/solidity/framework/contracts/examples/fixedRateBond/FixedRateBondFactory.sol) | Quote discovery exists. Program-specific references and a click-to-request route would extend it. A GUI could prefill the factory's `productPayload` from the quote and ask for missing inputs such as the buyer and aggregate nominal amount. The framework and factory supply the remaining constructor arguments. [Bond payload schema](https://github.com/finmath/smart-financial-contracts/blob/10c495b869f530d94a2a798445c7270a793de428/solidity/framework/contracts/examples/fixedRateBond/FixedRateBondLib.sol) |
| Requests and issuance | The recipient stores non-binding requests. `issueProductForRequests` takes one or more active requests for the same definition and revision, deploys one product with a separately supplied payload, and links it to each request. Direct issuance is also supported. [Trading contract](https://github.com/finmath/smart-financial-contracts/blob/10c495b869f530d94a2a798445c7270a793de428/solidity/framework/contracts/smartProductFramework/trading/TradingContract.sol) · [Workflow tests](https://github.com/finmath/smart-financial-contracts/blob/10c495b869f530d94a2a798445c7270a793de428/solidity/framework/test/ProductDefinitionRegistryWorkflowTest.js) | Grouped issuance exists. A program that requires a minimum number of requests or allocates quantities would need its own rules. A future order book would also need explicit consent to executable terms. |
| Shared catalog and XML | The registry administrator publishes named, versioned **definitions**, which clients can browse in pages. Each revision references a deployed factory and an exact finalized terms resource. The factory declares the required resource type and payload schema. Multiple definitions can reuse a factory with different templates. [Registry](https://github.com/finmath/smart-financial-contracts/blob/10c495b869f530d94a2a798445c7270a793de428/solidity/framework/contracts/smartProductFramework/productDefinitionRegistry/ProductDefinitionRegistry.sol) · [Factory interface](https://github.com/finmath/smart-financial-contracts/blob/10c495b869f530d94a2a798445c7270a793de428/solidity/framework/contracts/smartProductFramework/productFactories/IProductFactory.sol) | The existing catalog supports many factories and many participants. Keeping the exact template on the definition preserves that flexibility. |
| Product implementations | `FixedRateBondFactory` uses the framework deployment path. The standalone `FxSpotTradeFactory` lets either named party create a bilateral FX instance, which exposes its own XML template. Its framework integration is a proposal. [Bond factory](https://github.com/finmath/smart-financial-contracts/blob/10c495b869f530d94a2a798445c7270a793de428/solidity/framework/contracts/examples/fixedRateBond/FixedRateBondFactory.sol) · [FX factory](../../examples/fx-spot-trade/contracts/FxSpotTradeFactory.sol) · [FX integration proposal at that revision](https://github.com/finmath/smart-financial-contracts/blob/10c495b869f530d94a2a798445c7270a793de428/solidity/examples/fx-spot-trade/README.md#proposed-smart-product-framework-integration) | Bonds already demonstrate the proposed factory role. Offering FX through the same program catalog requires a framework-compatible FX factory. |
