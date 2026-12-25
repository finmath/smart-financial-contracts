package net.finmath.smartcontract.demo;

import java.io.PrintStream;
import java.math.BigInteger;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

import org.web3j.abi.FunctionEncoder;
import org.web3j.abi.FunctionReturnDecoder;
import org.web3j.abi.TypeReference;
import org.web3j.abi.datatypes.Address;
import org.web3j.abi.datatypes.Bool;
import org.web3j.abi.datatypes.DynamicArray;
import org.web3j.abi.datatypes.DynamicBytes;
import org.web3j.abi.datatypes.DynamicStruct;
import org.web3j.abi.datatypes.StaticStruct;
import org.web3j.abi.datatypes.Type;
import org.web3j.abi.datatypes.Utf8String;
import org.web3j.abi.datatypes.generated.Bytes32;
import org.web3j.abi.datatypes.generated.Int256;
import org.web3j.abi.datatypes.generated.Uint256;
import org.web3j.abi.datatypes.generated.Uint8;
import org.web3j.crypto.Hash;
import org.web3j.protocol.core.methods.response.Log;
import org.web3j.protocol.core.methods.response.TransactionReceipt;
import org.web3j.utils.Numeric;

/** Publishes the FX offering and trades through a participant's program on local Anvil. */
public final class FxSpotTradeFrameworkDemo {
    private static final Uint256 VERSION = new Uint256(1);
    private static final int EUR_FUNDING = 500, USD_FUNDING = 550;
    private static final int EUR_LEG = 100, USD_LEG = 110;

    private FxSpotTradeFrameworkDemo() { }

    public static void main(String[] args) throws Exception {
        if (args.length > 1) {
            throw new IllegalArgumentException("Usage: FxSpotTradeFrameworkDemo [path-to-fx-spot-trade]");
        }
        Path example = args.length == 1 ? Path.of(args[0]) : FXSpotTradeDemo.findRoot();
        Path framework = example.toAbsolutePath().resolve("../../smart-product-framework").normalize();
        try (LocalEvm chain = LocalEvm.startFramework(framework, System.getProperty("demo.anvilPort"))) {
            run(chain, framework, System.out);
        }
    }

    static Result run(LocalEvm chain, Path framework, PrintStream out) throws Exception {
        String admin = chain.accounts().get(0);
        String dealer = chain.accounts().get(1);
        String counterparty = chain.accounts().get(2);
        out.printf("FX spot on local chain %s at %s%n", chain.chainId(), chain.rpcUrl());
        if (chain.ownsAnvil()) {
            out.println("This temporary Anvil stops on exit. To inspect the deployment with the renderer,"
                    + " start Anvil separately and add -Ddemo.anvilPort=8545.");
        } else {
            out.println("Using your running Anvil. The deployment remains available after the demo exits.");
        }
        out.printf("Admin         %s%nDealer        %s%nCounterparty  %s%n", admin, dealer, counterparty);

        out.println("\n1. Deploy the Smart Product Framework");
        String participants = chain.deploy(admin, "ParticipantRegistry", List.of(new Address(admin)));
        String catalog = chain.deploy(admin, "ProductDefinitionRegistry", List.of(new Address(participants)));
        String library = chain.deploy(admin, "ProductLib", List.of());
        String factory = chain.deploy(admin, "FxSpotTradeProductFactory",
                List.of(new Address(catalog)), Map.of("ProductLib", library));
        String router = chain.call(factory, "settlementRouter", List.of(), Address.class).getValue();
        out.printf("Shared contracts deployed by the admin%n"
                + "  Participant registry     %s%n  Product definition catalog %s%n"
                + "  FX product factory       %s%n  Linked ProductLib          %s%n"
                + "  Factory's PvP router     %s%n",
                participants, catalog, factory, library, router);

        Bytes32 termsType = chain.call(factory, "productTermsTemplateResourceType", List.of(), Bytes32.class);
        String template = publishText(chain, admin, termsType, "application/xml",
                Files.readAllBytes(framework.resolve("resources/deployment/fx-spot-trade-terms.xml")));
        var definition = new DynamicStruct(new Utf8String("FX spot"),
                new StaticStruct(new Address(factory), new Address(template)));
        var published = chain.send(admin, catalog, "publishProductDefinition", List.of(definition));
        Log publication = LocalEvm.event(published, catalog, "ProductDefinitionPublished(bytes32,address,address)");
        Bytes32 definitionId = indexedBytes32(publication, 1);
        out.printf("Catalog published FX spot revision 1%n  Definition ID  %s%n  Shared XML     %s%n",
                Numeric.toHexString(definitionId.getValue()), template);

        onboard(chain, admin, participants, dealer, "00000000000000000098", "DLERDEFF");
        onboard(chain, admin, participants, counterparty, "00000000000000000195", "CPTYUS33");
        var created = chain.send(dealer, participants, "createProgram", List.of(new Address(catalog)));
        Log programCreated = LocalEvm.event(created, participants, "ProgramCreated(address,address,address)");
        String program = indexedAddress(programCreated, 2);
        byte[] stylesheet = Files.readAllBytes(framework.resolve(
                "products/fx-spot-trade/resources/fx-spot-trade-documentation.xslt"));
        Bytes32 legalType = new Bytes32(Numeric.hexStringToByteArray(
                Hash.sha3String("SPF:FX_SPOT_TRADE:LEGAL_DOCUMENTATION:V1")));
        String document = publishText(chain, dealer, legalType, "application/xslt+xml", stylesheet);
        chain.send(dealer, program, "setOffering", List.of(definitionId, VERSION, new Address(document)));
        chain.send(dealer, program, "setOfferingParticipant",
                List.of(definitionId, VERSION, new Address(counterparty), new Bool(true)));
        out.printf("Both parties confirmed their identity data.%n"
                + "The dealer opened a program, published its legal XSLT and admitted the counterparty.%n"
                + "  Dealer program %s%n  Legal XSLT     %s%nOnly the dealer needs a program.%n",
                program, document);

        out.println("\n2. Deploy two currency tokens");
        String base = deployToken(chain, admin, "EUR", EUR_FUNDING);
        String quote = deployToken(chain, admin, "USD", USD_FUNDING);
        out.printf("  Demo EUR (base)  %s%n  Demo USD (quote) %s%n"
                + "Each ERC-20 uses whole units and issues its supply to the admin.%n", base, quote);

        out.println("\n3. Fund the counterparties");
        chain.send(admin, base, "transfer", List.of(new Address(dealer), new Uint256(EUR_FUNDING)));
        chain.send(admin, quote, "transfer", List.of(new Address(counterparty), new Uint256(USD_FUNDING)));
        printAndCheckBalances(chain, out, base, quote, dealer, counterparty, 0, 0);

        out.println("\n4. Request an FX product, create it and initiate the trade");
        var requested = chain.send(counterparty, program, "createTradeRequest",
                List.of(definitionId, VERSION, new DynamicBytes(new byte[0])));
        Log tradeRequested = LocalEvm.event(requested, program, "TradeRequested(bytes32,address,bytes32)");
        Bytes32 requestId = indexedBytes32(tradeRequested, 3);
        out.printf("Counterparty called createTradeRequest on the dealer's program.%n  Non-binding request ID %s%n",
                Numeric.toHexString(requestId.getValue()));
        // The catalog supplies the provider. The deployment payload selects both tokens and the other participant.
        byte[] payload = abiEncode(new Address(base), new Address(quote), new Address(counterparty));
        var creation = chain.send(dealer, program, "createProductForRequests",
                List.of(new DynamicArray<>(Bytes32.class, requestId), new DynamicBytes(payload)));
        String product = indexedAddress(LocalEvm.event(creation, catalog, "ProductCreated(bytes32,uint256,address)"), 2);
        if (!chain.call(catalog, "isRegisteredProduct", List.of(new Address(product)), Bool.class).getValue()
                || !chain.call(router, "registeredTrade", List.of(new Address(product)), Bool.class).getValue()) {
            throw new IllegalStateException("Created product missing from catalog or settlement router");
        }
        out.printf("Dealer called createProductForRequests. Catalog and router registered the FX product.%n"
                + "  FX product %s%n", product);

        // Both parties use the same reviewed stylesheet bytes and signed amounts.
        Bytes32 reviewedHash = new Bytes32(Hash.sha3(stylesheet));
        String tradeData = Numeric.toHexString(abiEncode(new Address(document), reviewedHash));
        List<Type> terms = List.of(new Address(counterparty), new Address(dealer), new Utf8String(tradeData),
                new Int256(EUR_LEG), new Int256(-USD_LEG), new Utf8String("spot"));
        var inception = chain.send(counterparty, product, "inceptTrade", terms);
        String tradeId = FXSpotTradeDemo.inceptedTradeId(inception, product);
        String pinned = chain.call(product, "legalDocumentation", List.of(), Address.class).getValue();
        Bytes32 pinnedHash = chain.call(product, "legalDocumentationHash", List.of(), Bytes32.class);
        if (!BigInteger.ONE.equals(chain.call(product, "phase", List.of(), Uint8.class).getValue())
                || !document.equalsIgnoreCase(pinned) || !Arrays.equals(reviewedHash.getValue(), pinnedHash.getValue())) {
            throw new IllegalStateException("Inception did not record the trade and reviewed legal resource");
        }
        out.printf("Counterparty called inceptTrade. Trade %s proposes to receive %d EUR and pay %d USD.%n"
                + "  Pinned legal hash %s%n",
                tradeId, EUR_LEG, USD_LEG, Numeric.toHexString(reviewedHash.getValue()));

        out.println("\n5. Confirm and settle both currency legs");
        chain.send(dealer, base, "approve", List.of(new Address(router), new Uint256(EUR_LEG)));
        chain.send(counterparty, quote, "approve", List.of(new Address(router), new Uint256(USD_LEG)));
        out.printf("Dealer approved the router for %d EUR. Counterparty approved it for %d USD.%n", EUR_LEG, USD_LEG);
        List<Type> confirmationArgs = new ArrayList<>();
        confirmationArgs.add(new Utf8String(tradeId));
        confirmationArgs.addAll(terms);
        var confirmation = chain.send(dealer, product, "confirmTrade", confirmationArgs);
        out.printf("Dealer called confirmTrade with the exact inception terms.%n"
                + "One transaction settled both legs at block %s.%n  %s%n",
                confirmation.getBlockNumber(), confirmation.getTransactionHash());
        printTransfer(confirmation, out, base, "EUR", dealer, counterparty, EUR_LEG);
        printTransfer(confirmation, out, quote, "USD", counterparty, dealer, USD_LEG);
        printAndCheckBalances(chain, out, base, quote, dealer, counterparty, EUR_LEG, USD_LEG);
        if (!BigInteger.TWO.equals(chain.call(product, "phase", List.of(), Uint8.class).getValue())) {
            throw new IllegalStateException("FX product did not reach Settled");
        }
        out.printf("Trade %s settled. Both Transfer events and both parties' balances verified.%n", tradeId);
        if (!chain.ownsAnvil()) {
            String renderer = "http://localhost:8080/xml";
            String xml = renderer + "?contract=" + product + "&block=";
            out.printf("%nERC-8100 views for a renderer connected to %s%n", chain.rpcUrl());
            out.printf("  Definition  %s/part?contract=%s&partid=%s&block=%s%n",
                    renderer, catalog, new BigInteger(1, definitionId.getValue()), published.getBlockNumber());
            out.println("  Created     " + xml + creation.getBlockNumber());
            out.println("  Incepted    " + xml + inception.getBlockNumber());
            out.println("  Settled     " + xml + confirmation.getBlockNumber());
            FXSpotTradeDemo.printTradeParts(out, product, tradeId, creation, inception, confirmation);
            out.printf("  Trade HTML  %s/transform?contract=%s&block=%s&xslt=web3://%s:%s/content%n",
                    renderer, product, confirmation.getBlockNumber(), document, chain.chainId());
        }
        return new Result(participants, catalog, program, factory, router, base, quote,
                dealer, counterparty, product, tradeId, confirmation);
    }

    private static void onboard(LocalEvm chain, String admin, String registry, String party,
            String lei, String bic) throws Exception {
        var registration = new DynamicStruct(new Address(party), new Utf8String(lei), new Utf8String(bic));
        chain.send(admin, registry, "registerParticipant", List.of(registration));
        // Initial registration proposes revision 1. Each party computes the confirmation hash from its reviewed data.
        Uint256 revision = new Uint256(1);
        Uint256 epoch = chain.call(registry, "ownershipEpoch", List.of(), Uint256.class);
        byte[] reviewed = abiEncode(new Uint256(chain.chainId()), new Address(registry), new Address(party),
                revision, epoch, new Utf8String(lei), new Utf8String(bic));
        chain.send(party, registry, "confirmParticipantData", List.of(revision, new Bytes32(Hash.sha3(reviewed))));
    }

    private static String publishText(LocalEvm chain, String owner, Bytes32 type, String mediaType, byte[] content)
            throws Exception {
        return chain.deploy(owner, "TextResource", List.of(new Address(owner), type, new Utf8String(mediaType),
                new DynamicBytes(content), new Bytes32(Hash.sha3(content))));
    }

    private static String deployToken(LocalEvm chain, String admin, String currency, int supply) throws Exception {
        return chain.deploy(admin, "DemoToken", List.of(new Utf8String("Demo " + currency), new Utf8String(currency),
                new Address(admin), new Uint256(supply)));
    }

    private static byte[] abiEncode(Type... fields) {
        return Numeric.hexStringToByteArray(FunctionEncoder.encodeConstructor(List.of(fields)));
    }

    private static Bytes32 indexedBytes32(Log event, int topic) {
        return new Bytes32(Numeric.hexStringToByteArray(event.getTopics().get(topic)));
    }

    private static String indexedAddress(Log event, int topic) {
        var address = FunctionReturnDecoder.decodeIndexedValue(event.getTopics().get(topic),
                TypeReference.create(Address.class));
        return (String) address.getValue();
    }

    private static void printTransfer(TransactionReceipt receipt, PrintStream out, String token, String currency,
            String from, String to, int expectedAmount) {
        Log transfer = LocalEvm.event(receipt, token, "Transfer(address,address,uint256)");
        BigInteger amount = Numeric.toBigInt(transfer.getData());
        if (!from.equalsIgnoreCase(indexedAddress(transfer, 1)) || !to.equalsIgnoreCase(indexedAddress(transfer, 2))
                || !BigInteger.valueOf(expectedAmount).equals(amount)) {
            throw new IllegalStateException("Unexpected " + currency + " transfer in settlement receipt");
        }
        out.printf("  %s %s   %s -> %s%n", amount, currency, from, to);
    }

    private static void printAndCheckBalances(LocalEvm chain, PrintStream out, String base, String quote, String dealer,
            String counterparty, int eurExchanged, int usdExchanged) throws Exception {
        out.printf("  %-15s %6s %6s%n", "Account", "EUR", "USD");
        for (String party : List.of(dealer, counterparty)) {
            boolean isDealer = party.equals(dealer);
            List<Type> holder = List.of(new Address(party));
            BigInteger eur = chain.call(base, "balanceOf", holder, Uint256.class).getValue();
            BigInteger usd = chain.call(quote, "balanceOf", holder, Uint256.class).getValue();
            String role = isDealer ? "Dealer" : "Counterparty";
            if (!eur.equals(BigInteger.valueOf(isDealer ? EUR_FUNDING - eurExchanged : eurExchanged))
                    || !usd.equals(BigInteger.valueOf(isDealer ? usdExchanged : USD_FUNDING - usdExchanged))) {
                throw new IllegalStateException("Unexpected " + role + " balances: " + eur + " EUR, " + usd + " USD");
            }
            out.printf("  %-15s %6s %6s%n", role, eur, usd);
        }
    }

    record Result(String participantRegistry, String catalog, String program, String factory, String router,
            String baseToken, String quoteToken, String dealer, String counterparty, String product, String tradeId,
            TransactionReceipt confirmation) { }
}
