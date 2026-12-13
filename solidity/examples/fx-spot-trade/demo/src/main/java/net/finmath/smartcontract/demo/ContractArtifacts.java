package net.finmath.smartcontract.demo;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.web3j.utils.Numeric;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

/** Loads Foundry or Hardhat creation bytecode and links the library offsets recorded by solc. */
final class ContractArtifacts {
    private ContractArtifacts() { }

    static String deploymentBytecode(Path directory, String contract, Map<String, String> libraries) throws IOException {
        Path artifact = findArtifact(directory, contract);
        JsonNode json = new ObjectMapper().readTree(artifact.toFile());
        JsonNode bytecode = json.path("bytecode");
        // Foundry stores creation code and link references together. Hardhat stores them at the top level.
        String code = bytecode.isObject() ? bytecode.path("object").asText() : bytecode.asText();
        JsonNode references = (bytecode.isObject() ? bytecode : json).path("linkReferences");
        StringBuilder linked = new StringBuilder(Numeric.cleanHexPrefix(code));
        for (JsonNode source : references) {
            var entries = source.fields();
            while (entries.hasNext()) {
                var library = entries.next();
                String address = libraries.get(library.getKey());
                if (address == null || !address.matches("0x[0-9a-fA-F]{40}")) {
                    throw new IOException("Missing or invalid address for " + library.getKey() + " in " + artifact);
                }
                for (JsonNode offset : library.getValue()) {
                    int start = 2 * offset.path("start").asInt(-1);
                    if (start < 0 || offset.path("length").asInt() != 20 || start + 40 > linked.length()) {
                        throw new IOException("Invalid library link offset in " + artifact);
                    }
                    linked.replace(start, start + 40, Numeric.cleanHexPrefix(address));
                }
            }
        }
        if (linked.length() % 2 != 0 || !linked.toString().matches("[0-9a-fA-F]+")) {
            throw new IOException("Missing or unlinked deployment bytecode in " + artifact);
        }
        return "0x" + linked;
    }

    private static Path findArtifact(Path directory, String contract) throws IOException {
        String fileName = contract + ".json";
        Path foundryArtifact = directory.resolve(contract + ".sol").resolve(fileName);
        if (Files.isRegularFile(foundryArtifact)) return foundryArtifact;
        try (var files = Files.find(directory, Integer.MAX_VALUE,
                (path, attrs) -> attrs.isRegularFile() && path.getFileName().toString().equals(fileName))) {
            List<Path> matches = files.limit(2).toList();
            if (matches.size() != 1) {
                throw new IOException("Expected one " + fileName + " under " + directory + ", found " + matches);
            }
            return matches.get(0);
        }
    }
}
