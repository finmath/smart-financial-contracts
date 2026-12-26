package net.finmath.smartcontract.demo;

import static net.finmath.smartcontract.demo.LocalEvm.event;

import java.io.PrintStream;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

import org.web3j.abi.FunctionReturnDecoder;
import org.web3j.abi.TypeReference;
import org.web3j.abi.datatypes.Address;
import org.web3j.abi.datatypes.Bool;
import org.web3j.abi.datatypes.Event;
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

/**
 * Deploys, funds and settles a bilateral FX spot trade on local Anvil.
 * All token amounts are exact integers in their respective smallest units.
 */
public final class FXSpotTradeDemo {
    static final BigInteger BASE_AMOUNT = BigInteger.TEN.pow(18);
    static final BigInteger QUOTE_AMOUNT = BigInteger.valueOf(1_100_000);
    private static final BigInteger BASE_FUNDING = BASE_AMOUNT.multiply(BigInteger.valueOf(5));
    private static final BigInteger QUOTE_FUNDING = BigInteger.valueOf(10_000_000);
    static final String TRADE_DATA = "Party A receives 1 BASE and pays 1.10 QUOTE";
    static final String SETTLEMENT_DATA = "Atomic ERC-20 payment-versus-payment";

    private FXSpotTradeDemo() { }

    /**
     * Builds the contracts and runs the lifecycle on a temporary Anvil or the one at demo.anvilPort.
     * @param args optional path to the FX spot Foundry project
     * @throws Exception if building, a transaction or a verification fails
     */
    public static void main(String[] args) throws Exception {
        if (args.length > 1) {
            throw new IllegalArgumentException("Usage: FXSpotTradeDemo [path-to-fx-spot-trade]");
        }
        Path root = args.length == 1 ? Path.of(args[0]) : findRoot();
        try (LocalEvm chain = LocalEvm.start(root, System.getProperty("demo.anvilPort"))) {
            run(chain, System.out);
        }
    }

    static Result run(LocalEvm chain, PrintStream out) throws Exception {
        if (chain.ownsAnvil()) {
            out.println("This temporary Anvil stops on exit. To inspect XML, start Anvil separately"
                    + " and rerun with -Ddemo.anvilPort=8545.");
        } else {
            out.printf("Using existing Anvil at %s (chain ID %s). It will stay running.%n",
                    chain.rpcUrl(), chain.chainId());
        }
        String deployer = chain.accounts().get(0);
        String partyA = chain.accounts().get(1);
        String partyB = chain.accounts().get(2);
        out.printf("FX spot trade: receive 1 BASE / pay 1.10 QUOTE%n"
                + "Deployer: %s%nParty A:  %s%nParty B:  %s%n", deployer, partyA, partyB);

        out.println("\n1. Deploy the two ERC-20 tokens");
        String base = chain.deploy(deployer, "ERC20TokenExample", List.of(
                new Utf8String("Example Base Token"), new Utf8String("BASE"), new Uint8(18)));
        String quote = chain.deploy(deployer, "ERC20TokenExample", List.of(
                new Utf8String("Example Quote Token"), new Utf8String("QUOTE"), new Uint8(6)));
        out.printf("BASE (18 decimals): %s%nQUOTE (6 decimals): %s%n", base, quote);

        out.println("\n2. Mint 5 BASE and 10 QUOTE to the deployer");
        chain.send(deployer, base, "mint", List.of(new Address(deployer), new Uint256(BASE_FUNDING)));
        chain.send(deployer, quote, "mint", List.of(new Address(deployer), new Uint256(QUOTE_FUNDING)));
        equal(BASE_FUNDING, balance(chain, base, deployer), "Minted BASE balance");
        equal(QUOTE_FUNDING, balance(chain, quote, deployer), "Minted QUOTE balance");

        out.println("\n3. Transfer BASE to Party B and QUOTE to Party A");
        chain.send(deployer, base, "transfer", List.of(new Address(partyB), new Uint256(BASE_FUNDING)));
        TransactionReceipt funded = chain.send(deployer, quote, "transfer",
                List.of(new Address(partyA), new Uint256(QUOTE_FUNDING)));
        equal(BigInteger.ZERO, balance(chain, base, deployer), "Deployer BASE after distribution");
        equal(BigInteger.ZERO, balance(chain, quote, deployer), "Deployer QUOTE after distribution");
        verifyBalances(chain, base, quote, partyA, partyB, false);
        printBalances(chain, out, base, quote, partyA, partyB);

        out.println("\n4. Deploy the FX spot factory and its shared settlement router");
        String factory = chain.deploy(deployer, "FxSpotTradeFactory", List.of());
        String router = chain.call(factory, "settlementRouter", List.of(), Address.class).getValue();
        out.printf("Factory: %s%nRouter:  %s%n", factory, router);

        out.println("\n5. Approve the router for each party's outgoing token amount");
        // The router calls transferFrom on both tokens during confirmation.
        chain.send(partyA, quote, "approve", List.of(new Address(router), new Uint256(QUOTE_AMOUNT)));
        TransactionReceipt approved = chain.send(partyB, base, "approve",
                List.of(new Address(router), new Uint256(BASE_AMOUNT)));
        equal(QUOTE_AMOUNT, allowance(chain, quote, partyA, router), "Party A QUOTE allowance");
        equal(BASE_AMOUNT, allowance(chain, base, partyB, router), "Party B BASE allowance");

        out.println("\n6. Party A creates a trade instance for the two tokens and parties");
        // The factory constructor has no parties; createTrade fixes them on the instance.
        TransactionReceipt created = chain.send(partyA, factory, "createTrade", List.of(
                new Address(base), new Address(quote), new Address(partyA), new Address(partyB)));
        Log creation = event(created, factory, "TradeCreated(address,address,address,address,address,address)");
        String trade = (String) FunctionReturnDecoder.decodeIndexedValue(
                creation.getTopics().get(1), TypeReference.create(Address.class)).getValue();
        out.println("Trade instance: " + trade);
        equal(BigInteger.ZERO, phase(chain, trade), "Created phase");
        equal(true, chain.call(router, "registeredTrade", List.of(new Address(trade)), Bool.class).getValue(),
                "Router registration");
        verifyAddress(chain, trade, "partyA", partyA);
        verifyAddress(chain, trade, "partyB", partyB);
        verifyAddress(chain, trade, "baseToken", base);
        verifyAddress(chain, trade, "quoteToken", quote);
        verifyAddress(chain, trade, "settlementRouter", router);

        out.println("\n7. Party A incepts the trade: +1 BASE, -1.10 QUOTE");
        // Both signs are from Party A's perspective, including when Party B confirms.
        List<Type> terms = List.of(new Address(partyA), new Address(partyB), new Utf8String(TRADE_DATA),
                new Int256(BASE_AMOUNT), new Int256(QUOTE_AMOUNT.negate()), new Utf8String(SETTLEMENT_DATA));
        TransactionReceipt inception = chain.send(partyA, trade, "inceptTrade", terms);
        String tradeId = inceptedTradeId(inception, trade);
        out.println("Generated trade ID: " + tradeId);
        equal(tradeId, chain.call(trade, "tradeId", List.of(), Utf8String.class).getValue(), "Stored trade ID");
        equal(BigInteger.ONE, phase(chain, trade), "Incepted phase");
        verifyBalances(chain, base, quote, partyA, partyB, false);

        out.println("\n8. Party B confirms the same terms and atomically settles both legs");
        List<Type> confirmationTerms = new ArrayList<>();
        confirmationTerms.add(new Utf8String(tradeId));
        confirmationTerms.addAll(terms);
        TransactionReceipt confirmation = chain.send(partyB, trade, "confirmTrade", confirmationTerms);
        event(confirmation, trade, "TradeConfirmed(address,string)");
        event(confirmation, trade, "TradeTerminated(string,string)");
        equal(BigInteger.TWO, phase(chain, trade), "Settled phase");
        equal(true, chain.call(router, "consumedTrade", List.of(new Address(trade),
                new Bytes32(Numeric.hexStringToByteArray(Hash.sha3String(tradeId)))), Bool.class).getValue(),
                "Consumed trade ID");
        verifyBalances(chain, base, quote, partyA, partyB, true);
        equal(BigInteger.ZERO, allowance(chain, quote, partyA, router), "Consumed QUOTE allowance");
        equal(BigInteger.ZERO, allowance(chain, base, partyB, router), "Consumed BASE allowance");
        equal(BASE_FUNDING, chain.call(base, "totalSupply", List.of(), Uint256.class).getValue(), "BASE supply");
        equal(QUOTE_FUNDING, chain.call(quote, "totalSupply", List.of(), Uint256.class).getValue(), "QUOTE supply");
        printBalances(chain, out, base, quote, partyA, partyB);
        out.printf("Settlement transaction: %s%nSUCCESS: trade %s settled; balances and allowances verified.%n",
                confirmation.getTransactionHash(), tradeId);
        if (!chain.ownsAnvil()) {
            out.printf("%nXML links require the ERC-8100 renderer running on localhost:8080 connected to %s.%n",
                    chain.rpcUrl());
            printXml(out, "Trade created", trade, created);
            printXml(out, "Trade incepted", trade, inception);
            printXml(out, "Trade settled", trade, confirmation);
            printTradeParts(out, trade, tradeId, created, inception, confirmation);
            printXml(out, "BASE funded", base, funded);
            printXml(out, "BASE approved", base, approved);
            printXml(out, "BASE settled", base, confirmation);
            printXml(out, "QUOTE funded", quote, funded);
            printXml(out, "QUOTE approved", quote, approved);
            printXml(out, "QUOTE settled", quote, confirmation);
        }
        return new Result(deployer, partyA, partyB, base, quote, factory, router, trade, tradeId, confirmation);
    }

    private static void printXml(PrintStream out, String label, String contract, TransactionReceipt receipt) {
        out.printf("%-15s http://localhost:8080/xml?contract=%s&block=%s%n", label, contract, receipt.getBlockNumber());
    }

    static void printTradeParts(PrintStream out, String trade, String tradeId, TransactionReceipt created,
            TransactionReceipt inception, TransactionReceipt confirmation) {
        String parts = "http://localhost:8080/xml/part?contract=" + trade + "&partid=";
        String index = parts + "0&block=";
        out.println("Index (empty)   " + index + created.getBlockNumber());
        out.println("Index (open)    " + index + inception.getBlockNumber());
        out.println("Index (settled) " + index + confirmation.getBlockNumber());

        String part = parts + tradeId + "&block=";
        out.printf("%nRequired part XML for trade %s (renderer 2.9.0 also includes it in /xml)%n", tradeId);
        out.println("Part (incepted) " + part + inception.getBlockNumber());
        out.println("Part (settled)  " + part + confirmation.getBlockNumber());
        out.println();
    }

    static String inceptedTradeId(TransactionReceipt inception, String trade) {
        Log incepted = event(inception, trade, "TradeIncepted(address,address,string,string,int256,int256,string)");
        Event inceptionEvent = new Event("TradeIncepted", List.of(
                TypeReference.create(Address.class, true), TypeReference.create(Address.class, true),
                TypeReference.create(Utf8String.class), TypeReference.create(Utf8String.class),
                TypeReference.create(Int256.class), TypeReference.create(Int256.class),
                TypeReference.create(Utf8String.class)));
        List<Type> inceptionData = FunctionReturnDecoder.decode(incepted.getData(),
                inceptionEvent.getNonIndexedParameters());
        String tradeId = (String) inceptionData.get(0).getValue();
        if (tradeId.isBlank()) {
            throw new IllegalStateException("Inception did not emit a trade ID");
        }
        return tradeId;
    }

    static Path findRoot() {
        String configured = System.getProperty("demo.root");
        if (configured != null) {
            return Path.of(configured);
        }
        for (Path dir = Path.of("").toAbsolutePath(); dir != null; dir = dir.getParent()) {
            for (Path candidate : List.of(dir, dir.resolve("solidity/erc-8100-examples/fx-spot-trade"))) {
                if (Files.isRegularFile(candidate.resolve("contracts/FxSpotTradeFactory.sol"))) {
                    return candidate;
                }
            }
        }
        throw new IllegalArgumentException("Pass the path to solidity/erc-8100-examples/fx-spot-trade as an argument");
    }

    private static BigInteger phase(LocalEvm chain, String trade) throws Exception {
        return chain.call(trade, "phase", List.of(), Uint8.class).getValue();
    }

    private static BigInteger balance(LocalEvm chain, String token, String owner) throws Exception {
        return chain.call(token, "balanceOf", List.of(new Address(owner)), Uint256.class).getValue();
    }

    private static BigInteger allowance(LocalEvm chain, String token, String owner, String router) throws Exception {
        return chain.call(token, "allowance", List.of(new Address(owner), new Address(router)), Uint256.class).getValue();
    }

    private static void verifyAddress(LocalEvm chain, String trade, String getter, String expected) throws Exception {
        String actual = chain.call(trade, getter, List.of(), Address.class).getValue();
        equal(true, expected.equalsIgnoreCase(actual), getter);
    }

    private static void verifyBalances(LocalEvm chain, String base, String quote, String partyA, String partyB,
            boolean settled) throws Exception {
        BigInteger baseReceived = settled ? BASE_AMOUNT : BigInteger.ZERO;
        BigInteger quotePaid = settled ? QUOTE_AMOUNT : BigInteger.ZERO;
        equal(baseReceived, balance(chain, base, partyA), "Party A BASE");
        equal(QUOTE_FUNDING.subtract(quotePaid), balance(chain, quote, partyA), "Party A QUOTE");
        equal(BASE_FUNDING.subtract(baseReceived), balance(chain, base, partyB), "Party B BASE");
        equal(quotePaid, balance(chain, quote, partyB), "Party B QUOTE");
    }

    private static void printBalances(LocalEvm chain, PrintStream out, String base, String quote,
            String partyA, String partyB) throws Exception {
        out.printf("%-10s %12s %12s%n", "Account", "BASE", "QUOTE");
        for (String party : List.of(partyA, partyB)) {
            out.printf("%-10s %12s %12s%n", party.equals(partyA) ? "Party A" : "Party B",
                    new BigDecimal(balance(chain, base, party), 18).stripTrailingZeros().toPlainString(),
                    new BigDecimal(balance(chain, quote, party), 6).stripTrailingZeros().toPlainString());
        }
    }

    private static void equal(Object expected, Object actual, String description) {
        if (!Objects.equals(expected, actual)) {
            throw new IllegalStateException(description + ": expected " + expected + ", got " + actual);
        }
    }

    record Result(String deployer, String partyA, String partyB, String baseToken, String quoteToken,
            String factory, String router, String trade, String tradeId, TransactionReceipt confirmation) { }
}
