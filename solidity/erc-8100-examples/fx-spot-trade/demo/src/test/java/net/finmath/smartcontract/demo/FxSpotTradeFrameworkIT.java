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
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class FxSpotTradeFrameworkIT {
    @Test
    void createsProductThroughTheProgramAndSettlesBothTransfersInOneConfirmation() throws Exception {
        Path framework = Path.of(System.getProperty("demo.root")).resolve("../../smart-product-framework").toAbsolutePath().normalize();
        var console = new ByteArrayOutputStream();
        try (LocalEvm chain = LocalEvm.startFramework(framework);
             var out = new PrintStream(console, true, StandardCharsets.UTF_8)) {
            var result = FxSpotTradeFrameworkDemo.run(chain, framework, out);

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
            var stages = Pattern.compile("(?m)^([1-5])\\. ").matcher(tutorial).results()
                    .map(match -> match.group(1)).toList();
            assertEquals(List.of("1", "2", "3", "4", "5"), stages);
            String transcript = tutorial.toLowerCase(Locale.ROOT);
            assertTrue(transcript.contains(result.product().toLowerCase(Locale.ROOT)), "Show the FX contract address");
            assertTrue(transcript.contains(confirmation.getTransactionHash().toLowerCase(Locale.ROOT)), "Show the settlement receipt");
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
