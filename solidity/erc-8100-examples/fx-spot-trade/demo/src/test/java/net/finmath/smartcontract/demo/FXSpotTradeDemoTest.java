package net.finmath.smartcontract.demo;

import org.junit.jupiter.api.Test;
import org.web3j.abi.datatypes.Address;
import org.web3j.abi.datatypes.Bool;
import org.web3j.abi.datatypes.Type;
import org.web3j.abi.datatypes.Utf8String;
import org.web3j.abi.datatypes.generated.Bytes32;
import org.web3j.abi.datatypes.generated.Int256;
import org.web3j.abi.datatypes.generated.Uint256;
import org.web3j.abi.datatypes.generated.Uint8;
import org.web3j.crypto.Hash;
import org.web3j.protocol.core.methods.response.Log;
import org.web3j.utils.Numeric;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.PrintStream;
import java.math.BigInteger;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class FXSpotTradeDemoTest {
    private static final String TRANSFER_TOPIC = Hash.sha3String("Transfer(address,address,uint256)");

    @Test
    void settlesBothLegsInOneTransactionAndRejectsReplay() throws Exception {
        Path root = Path.of(System.getProperty("demo.root")).toAbsolutePath().normalize();
        var console = new ByteArrayOutputStream();
        try (LocalEvm chain = LocalEvm.start(root);
             PrintStream output = new PrintStream(console, true, StandardCharsets.UTF_8)) {
            FXSpotTradeDemo.Result result = FXSpotTradeDemo.run(chain, output);
            String transcript = console.toString(StandardCharsets.UTF_8);
            assertTrue(transcript.contains("-Ddemo.anvilPort=8545"));
            assertFalse(transcript.contains("/xml?contract="));
            assertFalse(transcript.contains("/xml/part?contract="));

            assertNotEquals(result.deployer(), result.partyA());
            assertNotEquals(result.deployer(), result.partyB());
            assertNotEquals(result.partyA(), result.partyB());
            assertNotEquals(result.baseToken(), result.quoteToken());
            assertFalse(result.tradeId().isBlank());
            assertAddress(chain, result.trade(), "partyA", result.partyA());
            assertAddress(chain, result.trade(), "partyB", result.partyB());
            assertAddress(chain, result.trade(), "baseToken", result.baseToken());
            assertAddress(chain, result.trade(), "quoteToken", result.quoteToken());
            assertAddress(chain, result.trade(), "settlementRouter", result.router());
            assertAddress(chain, result.factory(), "settlementRouter", result.router());
            assertAddress(chain, result.router(), "factory", result.factory());
            assertTrue(chain.call(result.router(), "registeredTrade", List.of(new Address(result.trade())),
                    Bool.class).getValue());
            assertEquals(BigInteger.TWO, chain.call(result.trade(), "phase", List.of(), Uint8.class).getValue());
            assertTrue(chain.call(result.router(), "consumedTrade", List.of(new Address(result.trade()),
                    new Bytes32(Hash.sha3(result.tradeId().getBytes(StandardCharsets.UTF_8)))), Bool.class).getValue());

            assertEquals(new BigInteger("5000000000000000000"),
                    chain.call(result.baseToken(), "totalSupply", List.of(), Uint256.class).getValue());
            assertEquals(new BigInteger("10000000"),
                    chain.call(result.quoteToken(), "totalSupply", List.of(), Uint256.class).getValue());
            assertFinalBalances(chain, result);
            assertEquals(BigInteger.ZERO, allowance(chain, result.baseToken(), result.partyB(), result.router()));
            assertEquals(BigInteger.ZERO, allowance(chain, result.quoteToken(), result.partyA(), result.router()));

            assertTrue(result.confirmation().isStatusOK());
            List<Log> transfers = result.confirmation().getLogs().stream()
                    .filter(log -> !log.getTopics().isEmpty() && TRANSFER_TOPIC.equals(log.getTopics().get(0)))
                    .toList();
            assertEquals(2, transfers.size(), "Both token legs must appear in the confirmation receipt");
            assertTransfer(transfers.get(0), result.baseToken(), result.partyB(), result.partyA(),
                    new BigInteger("1000000000000000000"));
            assertTransfer(transfers.get(1), result.quoteToken(), result.partyA(), result.partyB(),
                    new BigInteger("1100000"));
            for (Log transfer : transfers) {
                assertEquals(result.confirmation().getTransactionHash(), transfer.getTransactionHash());
            }

            List<Type> confirmation = List.of(new Utf8String(result.tradeId()), new Address(result.partyA()),
                    new Address(result.partyB()), new Utf8String(FXSpotTradeDemo.TRADE_DATA),
                    new Int256(FXSpotTradeDemo.BASE_AMOUNT), new Int256(FXSpotTradeDemo.QUOTE_AMOUNT.negate()),
                    new Utf8String(FXSpotTradeDemo.SETTLEMENT_DATA));
            IOException replayFailure = assertThrows(IOException.class,
                    () -> chain.send(result.partyB(), result.trade(), "confirmTrade", confirmation));
            assertTrue(replayFailure.getMessage().toLowerCase(Locale.ROOT).contains("revert"),
                    () -> "Replay must fail through an EVM revert: " + replayFailure.getMessage());
            assertFinalBalances(chain, result);
            assertEquals(BigInteger.TWO, chain.call(result.trade(), "phase", List.of(), Uint8.class).getValue());
        }
    }

    @Test
    void attachedDemoPrintsHistoricalXmlLinksAndLeavesAnvilRunning() throws Exception {
        Path root = Path.of(System.getProperty("demo.root"));
        var console = new ByteArrayOutputStream();
        try (LocalEvm owner = LocalEvm.start(root);
             var out = new PrintStream(console, true, StandardCharsets.UTF_8)) {
            String port = Integer.toString(URI.create(owner.rpcUrl()).getPort());
            FXSpotTradeDemo.Result result;
            try (LocalEvm attached = LocalEvm.start(root, port)) {
                assertFalse(attached.ownsAnvil());
                result = FXSpotTradeDemo.run(attached, out);
            }
            assertEquals(BigInteger.TWO, owner.call(result.trade(), "phase", List.of(), Uint8.class).getValue());
            String transcript = console.toString(StandardCharsets.UTF_8);
            assertTrue(transcript.contains("ERC-8100 renderer"));
            assertTrue(transcript.contains(owner.rpcUrl()));
            // This isolated Anvil mines one block per transaction.
            long settled = result.confirmation().getBlockNumber().longValueExact();
            assertXmlBlocks(transcript, result.trade(), settled - 2, settled - 1, settled);
            String index = "/xml/part?contract=" + result.trade() + "&partid=0&block=";
            assertTrue(transcript.contains(index + (settled - 2)));
            assertTrue(transcript.contains(index + (settled - 1)));
            assertTrue(transcript.contains(index + settled));
            String part = "/xml/part?contract=" + result.trade() + "&partid=" + result.tradeId() + "&block=";
            assertEquals(List.of(part + (settled - 1), part + settled),
                    transcript.lines().filter(line -> line.contains(part))
                            .map(line -> line.substring(line.indexOf(part))).toList());
            assertXmlBlocks(transcript, result.baseToken(), settled - 6, settled - 3, settled);
            assertXmlBlocks(transcript, result.quoteToken(), settled - 6, settled - 3, settled);
        }
    }

    private static void assertXmlBlocks(String transcript, String contract, long first, long second, long last) {
        String prefix = "http://localhost:8080/xml?contract=" + contract + "&block=";
        assertEquals(List.of(prefix + first, prefix + second, prefix + last),
                transcript.lines().filter(line -> line.contains(prefix))
                        .map(line -> line.substring(line.indexOf(prefix))).toList());
    }

    private static void assertFinalBalances(LocalEvm chain, FXSpotTradeDemo.Result result) throws Exception {
        assertEquals(new BigInteger("1000000000000000000"), balance(chain, result.baseToken(), result.partyA()));
        assertEquals(new BigInteger("4000000000000000000"), balance(chain, result.baseToken(), result.partyB()));
        assertEquals(new BigInteger("8900000"), balance(chain, result.quoteToken(), result.partyA()));
        assertEquals(new BigInteger("1100000"), balance(chain, result.quoteToken(), result.partyB()));
        assertEquals(BigInteger.ZERO, balance(chain, result.baseToken(), result.deployer()));
        assertEquals(BigInteger.ZERO, balance(chain, result.quoteToken(), result.deployer()));
    }

    private static BigInteger balance(LocalEvm chain, String token, String account) throws Exception {
        return chain.call(token, "balanceOf", List.of(new Address(account)), Uint256.class).getValue();
    }

    private static BigInteger allowance(LocalEvm chain, String token, String owner, String spender) throws Exception {
        return chain.call(token, "allowance", List.of(new Address(owner), new Address(spender)), Uint256.class).getValue();
    }

    private static void assertAddress(LocalEvm chain, String contract, String method, String expected) throws Exception {
        assertEquals(expected.toLowerCase(), chain.call(contract, method, List.of(), Address.class).getValue().toLowerCase());
    }

    private static void assertTransfer(Log log, String token, String from, String to, BigInteger amount) {
        assertEquals(token.toLowerCase(), log.getAddress().toLowerCase());
        assertEquals(3, log.getTopics().size());
        assertEquals(Numeric.toHexStringWithPrefixZeroPadded(Numeric.toBigInt(from), 64), log.getTopics().get(1));
        assertEquals(Numeric.toHexStringWithPrefixZeroPadded(Numeric.toBigInt(to), 64), log.getTopics().get(2));
        assertEquals(amount, Numeric.toBigInt(log.getData()));
    }
}
