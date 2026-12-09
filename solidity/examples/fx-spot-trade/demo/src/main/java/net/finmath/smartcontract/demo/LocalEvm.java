package net.finmath.smartcontract.demo;

import com.fasterxml.jackson.databind.ObjectMapper;
import okhttp3.OkHttpClient;
import org.web3j.abi.FunctionEncoder;
import org.web3j.abi.FunctionReturnDecoder;
import org.web3j.abi.TypeReference;
import org.web3j.abi.datatypes.Function;
import org.web3j.abi.datatypes.Type;
import org.web3j.protocol.Web3j;
import org.web3j.protocol.core.DefaultBlockParameterName;
import org.web3j.protocol.core.Response;
import org.web3j.protocol.core.methods.request.Transaction;
import org.web3j.protocol.core.methods.response.TransactionReceipt;
import org.web3j.protocol.http.HttpService;
import org.web3j.tx.response.PollingTransactionReceiptProcessor;
import org.web3j.utils.Numeric;

import java.io.IOException;
import java.math.BigInteger;
import java.net.InetAddress;
import java.net.Proxy;
import java.net.ServerSocket;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.TimeUnit;

/** Builds the contracts and owns a disposable local chain for one demonstration. */
final class LocalEvm implements AutoCloseable {
    private static final BigInteger CHAIN_ID = BigInteger.valueOf(31337);
    private static final BigInteger GAS_LIMIT = BigInteger.valueOf(15_000_000);
    private final Path root;
    private final Process anvil;
    private final String rpcUrl;
    private final OkHttpClient httpClient;
    private final HttpService httpService;
    private final Web3j web3;
    private final Thread shutdownHook;
    private List<String> accounts = List.of();
    private boolean closed;

    private LocalEvm(Path root, Process anvil, int port) {
        this.root = root;
        this.anvil = anvil;
        rpcUrl = "http://127.0.0.1:" + port;
        httpClient = new OkHttpClient.Builder().proxy(Proxy.NO_PROXY)
                .connectTimeout(Duration.ofSeconds(2)).callTimeout(Duration.ofSeconds(5)).build();
        httpService = new HttpService(rpcUrl, httpClient);
        web3 = Web3j.build(httpService);
        shutdownHook = new Thread(this::close, "fx-spot-demo-cleanup");
        Runtime.getRuntime().addShutdownHook(shutdownHook);
    }

    static LocalEvm start(Path root) throws Exception {
        root = root.toAbsolutePath().normalize();
        if (!Files.isRegularFile(root.resolve("foundry.toml"))) {
            throw new IllegalArgumentException("Not an FX Spot Foundry project: " + root);
        }
        Path logs = Files.createDirectories(root.resolve("demo/target"));
        Path buildLog = logs.resolve("forge-build.log");
        Process build = new ProcessBuilder("forge", "build").directory(root.toFile())
                .redirectErrorStream(true).redirectOutput(buildLog.toFile()).start();
        try {
            if (!build.waitFor(120, TimeUnit.SECONDS)) {
                throw new IOException("forge build timed out; see " + buildLog);
            }
            if (build.exitValue() != 0) {
                throw new IOException("forge build failed; see " + buildLog);
            }
        } finally {
            stopProcess(build);
        }

        int port;
        try (ServerSocket socket = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) {
            port = socket.getLocalPort();
        }
        Path anvilLog = logs.resolve("anvil.log");
        Process anvil = new ProcessBuilder("anvil", "--host", "127.0.0.1", "--port",
                Integer.toString(port), "--chain-id", CHAIN_ID.toString(), "--silent")
                .directory(root.toFile()).redirectErrorStream(true).redirectOutput(anvilLog.toFile()).start();
        LocalEvm evm = null;
        try {
            evm = new LocalEvm(root, anvil, port);
            evm.awaitStartup(anvilLog);
            return evm;
        } catch (Exception | Error failure) {
            if (evm != null) evm.close();
            else stopProcess(anvil);
            throw failure;
        }
    }

    private void awaitStartup(Path log) throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
        IOException lastFailure = null;
        while (System.nanoTime() < deadline) {
            if (!anvil.isAlive()) throw new IOException("Anvil stopped during startup; see " + log);
            try {
                var response = web3.ethAccounts().send();
                requireSuccess(response, "eth_accounts");
                accounts = List.copyOf(response.getAccounts());
                if (accounts.size() < 3) throw new IOException("Anvil must provide at least three accounts");
                var chain = web3.ethChainId().send();
                requireSuccess(chain, "eth_chainId");
                if (!CHAIN_ID.equals(chain.getChainId())) throw new IOException("Unexpected local chain ID");
                return;
            } catch (IOException unavailable) {
                lastFailure = unavailable;
                Thread.sleep(100);
            }
        }
        throw new IOException("Anvil did not become ready; see " + log, lastFailure);
    }

    List<String> accounts() {
        return accounts;
    }

    String rpcUrl() {
        return rpcUrl;
    }

    String deploy(String sender, String contract, List<Type> constructorArgs) throws Exception {
        Path artifact = root.resolve("out/" + contract + ".sol/" + contract + ".json");
        String bytecode = new ObjectMapper().readTree(artifact.toFile())
                .path("bytecode").path("object").asText();
        if (!bytecode.matches("(?:0x)?[0-9a-fA-F]+")) {
            throw new IOException("Missing or unlinked deployment bytecode in " + artifact);
        }
        String data = Numeric.prependHexPrefix(Numeric.cleanHexPrefix(bytecode))
                + FunctionEncoder.encodeConstructor(constructorArgs);
        String address = transact(sender, null, data).getContractAddress();
        if (address == null || !address.matches("0x[0-9a-fA-F]{40}")) {
            throw new IOException("Deployment did not return an address for " + contract);
        }
        return address;
    }

    TransactionReceipt send(String sender, String contract, String method, List<Type> args) throws Exception {
        return transact(sender, contract, FunctionEncoder.encode(new Function(method, args, List.of())));
    }

    private TransactionReceipt transact(String sender, String contract, String data) throws Exception {
        if (accounts.stream().noneMatch(sender::equalsIgnoreCase)) {
            throw new IllegalArgumentException("Sender is not an account on this demo chain: " + sender);
        }
        var gasPrice = web3.ethGasPrice().send();
        requireSuccess(gasPrice, "eth_gasPrice");
        Transaction tx = Transaction.createFunctionCallTransaction(sender, null,
                gasPrice.getGasPrice(), GAS_LIMIT, contract, data);
        var submitted = web3.ethSendTransaction(tx).send();
        requireSuccess(submitted, "eth_sendTransaction");
        String hash = submitted.getTransactionHash();
        if (hash == null) throw new IOException("Transaction submission returned no hash");
        TransactionReceipt receipt = new PollingTransactionReceiptProcessor(web3, 100, 300)
                .waitForTransactionReceipt(hash);
        if (!receipt.isStatusOK()) {
            throw new IOException("Transaction reverted: " + hash + " (" + receipt.getRevertReason() + ")");
        }
        return receipt;
    }

    <T extends Type> T call(String contract, String method, List<Type> inputs, Class<T> outputType)
            throws Exception {
        Function function = new Function(method, inputs, List.of(TypeReference.create(outputType)));
        var response = web3.ethCall(Transaction.createEthCallTransaction(accounts.get(0), contract,
                FunctionEncoder.encode(function)), DefaultBlockParameterName.LATEST).send();
        requireSuccess(response, "eth_call " + method);
        if (response.isReverted()) throw new IOException(method + " reverted: " + response.getRevertReason());
        List<Type> values = FunctionReturnDecoder.decode(response.getValue(), function.getOutputParameters());
        if (values.size() != 1) throw new IOException("Unexpected result from " + method);
        return outputType.cast(values.get(0));
    }

    private static void requireSuccess(Response<?> response, String operation) throws IOException {
        if (response.hasError()) throw new IOException(operation + ": " + response.getError().getMessage());
        if (response.getResult() == null) throw new IOException(operation + " returned no result");
    }

    @Override
    public synchronized void close() {
        if (closed) return;
        closed = true;
        try {
            web3.shutdown();
            try {
                httpService.close();
            } catch (IOException failure) {
                System.err.println("Could not close local RPC service: " + failure.getMessage());
            }
        } finally {
            httpClient.dispatcher().executorService().shutdown();
            httpClient.connectionPool().evictAll();
            stopProcess(anvil);
            if (Thread.currentThread() != shutdownHook) {
                try {
                    Runtime.getRuntime().removeShutdownHook(shutdownHook);
                } catch (IllegalStateException shuttingDown) {
                    // The registered hook will observe that this instance is already closed.
                }
            }
        }
    }

    private static void stopProcess(Process process) {
        if (!process.isAlive()) return;
        process.destroy();
        try {
            if (!process.waitFor(3, TimeUnit.SECONDS)) {
                process.destroyForcibly();
                process.waitFor(3, TimeUnit.SECONDS);
            }
        } catch (InterruptedException interrupted) {
            process.destroyForcibly();
            Thread.currentThread().interrupt();
        }
    }
}
