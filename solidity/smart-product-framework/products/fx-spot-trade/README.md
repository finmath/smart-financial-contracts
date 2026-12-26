# FX spot trades in the Smart Product Framework

A program creates one reusable FX instance for its controlling participant, one other participant, and two ERC-20 tokens. Either party can propose an exchange. The other confirms the two signed amounts, settling both legs atomically through the factory's shared PvP router. The counterparty can participate with zero programs.

[FxSpotTradeProduct](FxSpotTradeProduct.sol) inherits the reusable
[FxSpotTrade](FxSpotTrade.sol)
for the trade lifecycle and [AbstractProduct](../../base/products/AbstractProduct.sol)
for framework metadata and XML. The [factory](FxSpotTradeProductFactory.sol) deploys
one instance combining both. The standalone trade calls the product's
`_beforeInception` hook before recording each proposal.

## Run the Java walkthrough

Use Java 17+, Maven, Node.js 22.13+ and Foundry's `anvil` on your path.
By default the demo starts its own Anvil on a free port (chain ID 31337) and
stops it on exit, even if another node is listening on port 8545.
To view the trade in a browser, follow [Inspect the trade in the renderer](#inspect-the-trade-in-the-renderer).

For a disposable run, start at the repository root.

```sh
cd solidity/smart-product-framework
npm ci
npm run build
mvn -f ../erc-8100-examples/fx-spot-trade/demo/pom.xml -Pframework-fx compile exec:java
```

1. The admin deploys the participant registry, product catalog, linked FX factory and XML terms resource, and publishes the FX definition. Both participants confirm their registration. The dealer creates a program, selects its legal document and admits the counterparty.
2. Deploy two demonstration ERC-20 tokens, EUR and USD. Each uses whole units (zero decimals).
3. Fund the dealer with 500 EUR and the counterparty with 550 USD.
4. The counterparty requests FX through the dealer's program. The dealer fulfils the request, creating a bilateral instance. The counterparty proposes to receive 100 EUR and pay 110 USD.
5. Each payer approves the router for its leg. The dealer confirms the trade ID and terms. The two token transfers appear in the same transaction. The dealer finishes with 400 EUR and 110 USD, the counterparty with 100 EUR and 440 USD.

The console shows the deployment addresses, trade ID, settlement transaction and balances. The demo uses the first three unlocked Anvil accounts as admin, dealer and counterparty.

To run the integration test against a fresh chain, use the same directory and compiled contracts.

```sh
mvn -f ../erc-8100-examples/fx-spot-trade/demo/pom.xml -Pframework-fx test
```

[Java walkthrough source](../../../erc-8100-examples/fx-spot-trade/demo/src/main/java/net/finmath/smartcontract/demo/FxSpotTradeFrameworkDemo.java) · [Integration test](../../../erc-8100-examples/fx-spot-trade/demo/src/test/java/net/finmath/smartcontract/demo/FxSpotTradeFrameworkIT.java)

## Inspect the trade in the renderer

The renderer and the demo must use the **same running Anvil**. If you already
have the two services below running, go straight to terminal 3.

**Terminal 1** — Start Anvil and leave it running.

```sh
anvil --host 127.0.0.1 --port 8545 --chain-id 1337
```

**Terminal 2** — Start the ERC-8100 renderer with JBang and Java 21.

```sh
jbang --java 21 -Dethereum.rpcUrl=http://127.0.0.1:8545 -Dethereum.chainId=1337 \
  net.finmath:representable-contract-state-web:2.9.0
```

**Terminal 3** — From the repository root, build the framework once and run
the Java walkthrough with `-Ddemo.anvilPort=8545`.

```sh
npm ci --prefix solidity/smart-product-framework
npm run build --prefix solidity/smart-product-framework
mvn -f solidity/erc-8100-examples/fx-spot-trade/demo/pom.xml \
  -Pframework-fx -Ddemo.anvilPort=8545 compile exec:java
```

The port selects an existing Anvil on `127.0.0.1` (chain ID 1337 or 31337).
Use a local test chain with unlocked demo accounts. The demo deploys new
contracts on each run and leaves the node running. Keep both services open.

Open the links printed at the end of the run. Each uses the corresponding
transaction's block number, so you can compare earlier states after settlement.
Renderer 2.9.0 includes the trade history under `Trades` in `/xml`.
Use `/xml/part` to inspect the index or a single trade at the same block.

| Link | Renderer endpoint | What to look for |
| --- | --- | --- |
| Definition | `/xml/part` | Catalog entry with the definition ID as a decimal `partid` |
| Created, Incepted, Settled | `/xml` | FX product phases 0, 1 and 2, respectively |
| Index (empty, open, settled) | `/xml/part` | Product part 0 with the last assigned trade ID and current open trades |
| Part (incepted, settled) | `/xml/part` | Required trade XML at the inception and settlement blocks, using the decimal trade ID |
| Trade HTML | `/xml/transform` | Settled trade with both legs, rendered with the on-chain stylesheet |

For the latest state, omit `block` from the FX product URL. Block 0 predates
the deployment. If the renderer reports no ABI data, check the **FX product**
address on the renderer's RPC endpoint. The participant registry and the
framework's demo currency tokens do not implement `stateXmlTemplate()`.
Set `FX_PRODUCT` to the address printed by the run before checking its code.

```sh
cast block-number --rpc-url http://127.0.0.1:8545
cast code "$FX_PRODUCT" --rpc-url http://127.0.0.1:8545
```

A result of `0x` means there is no contract code at that address on this
chain at the latest block.

## Publishing an FX offering

For an existing deployment, use a new `ParticipantRegistry` and a catalog pointing to it. The registry deploys the program code, and earlier programs lack the offering lifecycle or bilateral request checks.

1. Deploy `FxSpotTradeProductFactory(productRegistry)` with its `ProductLib` link. The factory deploys its own settlement router.
2. The catalog administrator publishes a definition containing the factory and a finalized FX terms `TextResource`. Use `publishFxSpotTerms(publishText, factory)` to publish the XML fragment with the factory's required resource type.
3. The offering participant publishes a finalized legal XSLT resource or reuses one. The example helper `publishFxSpotExampleDocumentation(publishText)` publishes the shared FX stylesheet. Each helper takes a callback `publishText(resourceType, mediaType, text)` that creates and returns a finalized `TextResource`.
4. On its program, the participant calls `setOffering(id, version, legalResource)` and `setOfferingParticipant(id, version, otherParticipant, true)`.

[Resource publishers](../../resources/deployment/publish.js) · [FX XML terms](../../resources/deployment/fx-spot-trade-terms.xml) · [Example stylesheet](resources/fx-spot-trade-documentation.xslt)

## Creating an FX instance and trading

Encode the deployment payload with ethers. The registry supplies the provider and the originating program.

```js
const payload = AbiCoder.defaultAbiCoder().encode(
    ["address", "address", "address"], [baseToken, quoteToken, otherParticipant]
);
await program.createProduct(id, version, payload);
```

To request an instance, the other participant calls `createTradeRequest(id, version, requestBytes)` on the provider's program. The provider passes the resulting request ID to `createProductForRequests([requestId], payload)`. Every request used for that instance must belong to `otherParticipant`. Request bytes are non-binding and may be empty. The deployment payload fixes the token addresses, and the parties agree to exact amounts at inception and confirmation.

Read the product address from the registry's `ProductCreated` event. Each payer approves the factory's `settlementRouter()` for the ERC-20 amount it owes. For each new trade either party calls `inceptTrade`, specifying the signed base and quote amounts from its own perspective. A positive amount is received and a negative amount is delivered. Each inception requires the current definition revision, an active definition and offering, and an eligible counterparty.

Suspending an offering stops new exchanges on existing instances. The provider can still create an instance from an open request, but the parties must wait for reactivation to start trading. Retirement permanently closes the offering and expires its outstanding requests. Both actions leave confirmations and cancellations of open trades available.

For the first trade, the inceptor reviews the offering's legal resource and encodes its address and content hash as the ERC-6123 `tradeData` string. The first successful inception pins those values for the instance's lifetime, even if the trade is cancelled. If the provider updates the legal resource on the same offering revision, later trades on the instance still use the pinned resource. Create a new instance to adopt the updated document.

```js
const tradeData = AbiCoder.defaultAbiCoder().encode(
    ["address", "bytes32"], [reviewedLegalResource, reviewedContentHash]
);
```

The other party calls `confirmTrade` with the generated ID and the original terms, including the same `tradeData`. The inceptor can cancel an open trade. A pending trade can still be confirmed or cancelled if the revision changes, the definition becomes inactive, or the counterparty loses eligibility. `getTrade(tradeId)` retains the record of each completed or cancelled trade.

The framework's ERC-8100 v2 envelope identifies `FxSpotTradeState` and includes the definition's XML fragment. The offering's separate legal resource appears in the envelope from the first successful inception. The example stylesheet renders the resolved `FxSpotTrade` element. See [open trades and individual parts](resources/README.md#open-trades-and-individual-parts) for the main view and per-trade XML.

## Possible extensions

- Add an optional FX form schema and quote provider for GUI entry. Today applications encode the deployment payload and call the program directly.
- Decide whether an offering should restrict the permitted currency-token pair. Today the provider selects it for each instance.
- If an instance should support multiple legal versions, define how each trade ID records and exposes the reviewed document.

[Standalone FX demo and settlement walkthrough](../../../erc-8100-examples/fx-spot-trade/README.md)
