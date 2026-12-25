package net.finmath.smartcontract.demo;

import org.junit.jupiter.api.Test;
import org.web3j.abi.datatypes.Address;
import org.web3j.abi.datatypes.Bool;
import org.web3j.abi.datatypes.Type;
import org.web3j.abi.datatypes.Utf8String;
import org.web3j.abi.datatypes.generated.Uint8;
import org.web3j.abi.datatypes.generated.Uint256;
import org.web3j.protocol.core.methods.response.Log;
import org.web3j.protocol.core.methods.response.TransactionReceipt;
import org.web3j.utils.Numeric;

import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.math.BigInteger;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class FxSpotTradeFrameworkIT {
    private static final Path FRAMEWORK = Path.of(System.getProperty("demo.root"))
            .resolve("../../smart-product-framework").toAbsolutePath().normalize();

    @Test
    void createsProductThroughTheProgramAndSettlesBothTransfersInOneConfirmation() throws Exception {
        var console = new ByteArrayOutputStream();
        try (LocalEvm chain = LocalEvm.startFramework(FRAMEWORK);
             var out = new PrintStream(console, true, StandardCharsets.UTF_8)) {
            var result = FxSpotTradeFrameworkDemo.run(chain, FRAMEWORK, out);

            List<Type> productAddress = List.of(new Address(result.product()));
            assertTrue(chain.call(result.catalog(), "isRegisteredProduct", productAddress, Bool.class).getValue());
            assertTrue(chain.call(result.factory(), "isFactoryDeployedProduct", productAddress, Bool.class).getValue());
            assertTrue(chain.call(result.router(), "registeredTrade", productAddress, Bool.class).getValue());
            assertEquals(new Address(result.program()), chain.call(result.product(), "originatingProgram", List.of(), Address.class));
            assertEquals(new Address(result.dealer()), chain.call(result.participantRegistry(), "participantOfProgram",
                    List.of(new Address(result.program())), Address.class));
            assertEquals(result.tradeId(), chain.call(result.product(), "tradeId", List.of(), Utf8String.class).getValue());
            assertEquals(BigInteger.TWO, chain.call(result.product(), "phase", List.of(), Uint8.class).getValue(), "Settled");

            var confirmation = result.confirmation();
            assertTrue(confirmation.isStatusOK());
            assertEquals(new Address(result.dealer()), new Address(confirmation.getFrom()));
            assertEquals(new Address(result.product()), new Address(confirmation.getTo()));
            assertTransfer(confirmation, result.baseToken(), result.dealer(), result.counterparty(), 100);
            assertTransfer(confirmation, result.quoteToken(), result.counterparty(), result.dealer(), 110);
            assertBalance(chain, result.baseToken(), result.dealer(), 400);
            assertBalance(chain, result.quoteToken(), result.dealer(), 110);
            assertBalance(chain, result.baseToken(), result.counterparty(), 100);
            assertBalance(chain, result.quoteToken(), result.counterparty(), 440);

            String tutorial = console.toString(StandardCharsets.UTF_8);
            assertTrue(tutorial.contains("-Ddemo.anvilPort=8545"));
            assertFalse(tutorial.contains("/xml?contract="), "Disposable deployments must not advertise dead links");
            var stages = Pattern.compile("(?m)^([1-5])\\. ").matcher(tutorial).results()
                    .map(match -> match.group(1)).toList();
            assertEquals(List.of("1", "2", "3", "4", "5"), stages);
            String transcript = tutorial.toLowerCase(Locale.ROOT);
            assertTrue(transcript.contains(result.product().toLowerCase(Locale.ROOT)), "Show the FX contract address");
            assertTrue(transcript.contains(confirmation.getTransactionHash().toLowerCase(Locale.ROOT)), "Show the settlement receipt");
        }
    }

    @Test
    void attachedDemoLeavesTheProductAndRendererLinksAvailable() throws Exception {
        var console = new ByteArrayOutputStream();
        try (LocalEvm owner = LocalEvm.startFramework(FRAMEWORK);
             var out = new PrintStream(console, true, StandardCharsets.UTF_8)) {
            String port = Integer.toString(URI.create(owner.rpcUrl()).getPort());
            FxSpotTradeFrameworkDemo.Result result;
            try (LocalEvm attached = LocalEvm.startFramework(FRAMEWORK, port)) {
                assertFalse(attached.ownsAnvil());
                result = FxSpotTradeFrameworkDemo.run(attached, FRAMEWORK, out);
            }
            assertEquals(BigInteger.TWO, owner.call(result.product(), "phase", List.of(), Uint8.class).getValue());
            String stylesheet = owner.call(result.product(), "legalDocumentationURI", List.of(), Utf8String.class).getValue();
            String transcript = console.toString(StandardCharsets.UTF_8);
            String query = "?contract=" + result.product() + "&block=";
            assertTrue(transcript.contains("/xml/part?contract=" + result.catalog() + "&partid="));
            var blocks = Pattern.compile(Pattern.quote("/xml" + query) + "(\\d+)").matcher(transcript).results()
                    .map(match -> new BigInteger(match.group(1))).toList();
            assertEquals(3, blocks.size());
            String part = "/xml/part?contract=" + result.product() + "&partid=" + result.tradeId() + "&block=";
            assertFalse(transcript.contains(part + blocks.get(0)));
            assertTrue(transcript.contains(part + blocks.get(1)));
            assertTrue(transcript.contains(part + blocks.get(2)));
            for (BigInteger block : blocks) {
                assertTrue(transcript.contains("/xml/part?contract=" + result.product() + "&partid=0&block=" + block));
            }
            assertTrue(blocks.get(0).signum() > 0 && blocks.get(0).compareTo(blocks.get(1)) < 0);
            assertTrue(blocks.get(1).compareTo(blocks.get(2)) < 0);
            assertEquals(result.confirmation().getBlockNumber(), blocks.get(2));
            assertTrue(transcript.contains("/xml/transform" + query + blocks.get(2) + "&xslt=" + stylesheet));
        }
    }

    @Test
    void invalidPortsCannotSilentlyStartAnotherChain() {
        for (String invalid : List.of("", "0", "65536", "http://example.org:8545")) {
            assertThrows(IllegalArgumentException.class, () -> LocalEvm.startFramework(FRAMEWORK, invalid));
        }
    }

    private static void assertTransfer(TransactionReceipt confirmation, String token, String payer,
                                       String receiver, long amount) {
        Log transfer = LocalEvm.event(confirmation, token, "Transfer(address,address,uint256)");
        assertEquals(Numeric.toBigInt(payer), Numeric.toBigInt(transfer.getTopics().get(1)));
        assertEquals(Numeric.toBigInt(receiver), Numeric.toBigInt(transfer.getTopics().get(2)));
        assertEquals(BigInteger.valueOf(amount), Numeric.toBigInt(transfer.getData()));
    }

    private static void assertBalance(LocalEvm chain, String token, String owner, long expected) throws Exception {
        assertEquals(BigInteger.valueOf(expected),
                chain.call(token, "balanceOf", List.of(new Address(owner)), Uint256.class).getValue());
    }
}
