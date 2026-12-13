import { AbiCoder, Contract, ZeroAddress, id, keccak256, toQuantity } from "ethers";

const quoteTuple = "(string symbol, int256 durationInDays, uint256 settlementDate, uint256 maturityDate, string dayCountConvention, uint256 couponRateBps, string currency, int256 yieldBps, uint256 issuePriceE8, uint256 redemptionValueE8, uint256 minNotionalE8, uint256 maxNotionalE8)";
const activeQuotesId = id("activeQuotes(bytes32)").slice(0, 10);
const quoteVersionId = id("quoteVersion(bytes32,bytes32)").slice(0, 10);
const indicationAbi = [
    "function supportsInterface(bytes4) view returns (bool)",
    "function indicationStatus(bytes32) view returns (uint8)",
    `function activeQuotes(bytes32) view returns (${quoteTuple}[])`,
    "function quoteVersion(bytes32,bytes32) view returns (uint256)"
];
const abi = AbiCoder.defaultAbiCoder();

function sameHex(left, right) {
    return typeof left === "string" && typeof right === "string" && left.toLowerCase() === right.toLowerCase();
}

function compareCurrency(settlementCurrency, quoteCurrency) {
    const expected = settlementCurrency?.trim().toUpperCase();
    const actual = quoteCurrency.trim().toUpperCase();
    if (!expected || !actual) return "unchecked";
    return expected === actual ? "match" : "mismatch";
}

function compareNominal(nominal, currencyStatus, quote) {
    if (nominal == null || currencyStatus !== "match") return "unchecked";
    const { value, scale } = nominal;
    if (!Number.isInteger(scale) || scale < 0 || scale > 77 ||
        (typeof value === "number" && !Number.isSafeInteger(value)) || !/^\d+$/.test(String(value))) {
        throw new Error("Nominal requires a nonnegative integer value and a decimal scale from 0 to 77");
    }
    // Compare in common units without dividing. Zero denotes an open end of the quote band.
    const amount = BigInt(value) * 100_000_000n;
    const factor = 10n ** BigInt(scale);
    if (amount < quote.minNotionalE8 * factor ||
        (quote.maxNotionalE8 !== 0n && amount > quote.maxNotionalE8 * factor)) return "outside";
    return "within";
}

function describeQuote(quote, reference, settlementCurrency, nominal, convention) {
    const currencyStatus = compareCurrency(settlementCurrency, quote.currency);
    const nominalStatus = compareNominal(nominal, currencyStatus, quote);
    const dayCountMatches = convention == null || quote.dayCountConvention === convention;
    return {
        symbol: quote.symbol, symbolId: reference.symbolId, currency: quote.currency,
        minNotionalE8: String(quote.minNotionalE8), maxNotionalE8: String(quote.maxNotionalE8),
        dayCountConvention: quote.dayCountConvention, dayCountMatches, currencyStatus, nominalStatus,
        compatible: dayCountMatches && currencyStatus !== "mismatch", reference,
        ...(nominalStatus === "outside" && { warning: "The nominal is outside the quote band. Different terms may still be requested." })
    };
}

function quoteHash(quote) {
    return keccak256(abi.encode([quoteTuple], [quote]));
}

async function canonicalHash(provider, height) {
    // A JSON-RPC provider can cache getBlock(height). The final check must observe a fresh header.
    const block = typeof provider.send === "function"
        ? await provider.send("eth_getBlockByNumber", [toQuantity(height), false])
        : await provider.getBlock(height);
    if (!block?.hash) throw new Error("The header for the original quote block is unavailable");
    return block.hash;
}

async function publishedAtOrigin(selected, desk, registry, indication, provider) {
    const at = { blockTag: selected.blockNumber };
    // The factory registers its canonical desk in the same transaction that creates it.
    if (await provider.getCode(desk.target, at.blockTag) === "0x") return false;
    const { productIndication, indicationId } = await desk.productIndicationOfDefinition(selected.definitionId, at);
    if (!sameHex(productIndication, selected.indicationAddress) || !sameHex(indicationId, selected.indicationId)) return false;
    // An assignment can only exist for a published definition. A revision can reuse the same source.
    const [definition, readable, status] = await Promise.all([
        registry.productDefinitionState(selected.definitionId, at), indication.supportsInterface(activeQuotesId, at),
        indication.indicationStatus(indicationId, at)
    ]);
    if (String(definition.version) !== selected.definitionVersion || !readable || status !== 1n) return false;
    const [board, versioned] = await Promise.all([
        indication.activeQuotes(indicationId, at), indication.supportsInterface(quoteVersionId, at)
    ]);
    const quote = board.find(item => sameHex(id(item.symbol), selected.symbolId));
    if (!quote || !sameHex(quoteHash(quote), selected.quoteHash)) return false;
    const version = versioned ? String(await indication.quoteVersion(indicationId, selected.symbolId, at)) : undefined;
    return version === selected.quoteVersion;
}

async function matchesPublication(selected, current, desk, registry, indication, provider) {
    if (!sameHex(selected.quoteHash, current.quoteHash) || selected.quoteVersion !== current.quoteVersion ||
        !Number.isSafeInteger(selected.blockNumber) || selected.blockNumber < 0 ||
        selected.blockNumber > current.blockNumber) return false;
    if (!sameHex(await canonicalHash(provider, selected.blockNumber), selected.blockHash)) return false;
    if (selected.blockNumber === current.blockNumber) return sameHex(current.blockHash, selected.blockHash);
    if (!await publishedAtOrigin(selected, desk, registry, indication, provider)) return false;
    return sameHex(await canonicalHash(provider, selected.blockNumber), selected.blockHash);
}

/** Resolve optional quote inputs at a mined block. Replay an option.reference to select that publication. */
export async function loadFormQuote({
    schema, desk, registry, definitionId, definitionVersion, symbolId, selectedQuote, settlementCurrency, nominal, provider, at, blockHash, hasRequest
}) {
    const selection = {
        options: [], activeQuoteCount: 0, quoteSelectionRequired: false,
        explicitlyRequested: selectedQuote != null || symbolId != null,
        settlementCurrency: settlementCurrency?.trim().toUpperCase() || null,
        nominal: nominal == null ? null : { value: String(nominal.value), scale: nominal.scale }
    };
    function result(status, reason) {
        selection.status = status;
        selection.reason = reason;
        selection.quoteSelectionRequired = status !== "selected" && selection.options.some(option => option.compatible);
        return { selection };
    }

    const hasQuoteFields = Object.values(schema.fields).some(field =>
        field.sources?.some(source => source.path.startsWith("quote.")));
    if (!hasQuoteFields) return result("notApplicable", "The form declares no quote fields.");
    if (!desk) return result("unavailable", "No recipient desk was supplied for quote lookup.");
    if (!provider) return result("unavailable", "No provider was supplied for quote lookup.");
    selection.recipientDesk = await desk.getAddress();
    const { productIndication, indicationId } = await desk.productIndicationOfDefinition(definitionId, at);
    if (productIndication === ZeroAddress) return result(selectedQuote ? "stale" : "unavailable", "The desk has no indication for this revision.");
    Object.assign(selection, { indicationAddress: productIndication, indicationId });
    const source = { recipientDesk: selection.recipientDesk, definitionId, indicationAddress: productIndication, indicationId };
    if (definitionVersion != null) source.definitionVersion = String(definitionVersion);
    const sourceChanged = selectedQuote != null && !Object.entries(source).every(([key, value]) => sameHex(selectedQuote[key], value));
    const indication = new Contract(productIndication, indicationAbi, provider);
    if (!await indication.supportsInterface(activeQuotesId, at)) {
        return result(selectedQuote ? "stale" : "unsupported", sourceChanged
            ? "The selected source changed. Quotes from the current indication cannot be read automatically."
            : "Quotes from this indication cannot be read automatically.");
    }
    if (await indication.indicationStatus(indicationId, at) !== 1n) {
        return result(selectedQuote ? "stale" : "unavailable", "The desk's assigned indication is inactive.");
    }
    const [active, versioned] = await Promise.all([
        indication.activeQuotes(indicationId, at), indication.supportsInterface(quoteVersionId, at)
    ]);
    selection.activeQuoteCount = active.length;
    if (!active.length) return result(selectedQuote ? "stale" : "unavailable", "The assigned indication has no active quotes.");
    const hash = blockHash ?? (await provider.getBlock(at.blockTag))?.hash;
    if (!hash) throw new Error("The requested quote block is unavailable");
    const convention = schema.fixedConventions?.dayCountConvention?.value;
    selection.options = await Promise.all(active.map(async quote => {
        const key = id(quote.symbol);
        const reference = {
            ...source, symbolId: key, blockNumber: at.blockTag, blockHash: hash,
            quoteHash: quoteHash(quote)
        };
        if (versioned) reference.quoteVersion = String(await indication.quoteVersion(indicationId, key, at));
        return describeQuote(quote, reference, settlementCurrency, nominal, convention);
    }));

    if (sourceChanged) return result("stale", "The selected desk, product definition revision or indication has changed.");
    const key = selectedQuote?.symbolId ?? symbolId;
    if (selectedQuote != null && (!selectedQuote.symbolId || (symbolId != null && !sameHex(key, symbolId)))) {
        return result("stale", "The quote selection does not identify the requested symbol.");
    }
    if (key == null && active.length > 1) {
        if (!selection.options.some(option => option.compatible)) {
            return result("incompatible", "Every active quote has an incompatible currency or day-count convention.");
        }
        return result("selectionRequired", "Choose an active quote to use its values.");
    }
    const index = key == null ? 0 : selection.options.findIndex(option => sameHex(option.symbolId, key));
    if (index < 0) return result(selectedQuote ? "stale" : "unavailable", "The selected quote is unknown or inactive.");
    const option = selection.options[index];
    if (selectedQuote != null && !await matchesPublication(selectedQuote, option.reference, desk, registry, indication, provider)) {
        return result("stale", "The selected quote or its original block has changed. Select the current publication again.");
    }
    if (option.currencyStatus === "mismatch") return result("currencyMismatch", "The quote currency differs from the settlement currency.");
    if (!option.dayCountMatches) return result("dayCountMismatch", "The quote has an incompatible day-count convention.");
    if (symbolId != null && selectedQuote == null) {
        return result("selectionRequired", "Review the quote and select its complete publication reference to use its values.");
    }
    if (selectedQuote == null && hasRequest) {
        return result("selectionRequired", "The request does not record a quote. Select a current quote explicitly.");
    }
    if (selectedQuote == null && option.currencyStatus === "unchecked") {
        return result("selectionRequired", "The settlement currency could not be compared. Select a quote explicitly to use it.");
    }
    selection.symbolId = option.symbolId;
    selection.reference = selectedQuote == null ? option.reference : {
        ...option.reference, blockNumber: selectedQuote.blockNumber, blockHash: selectedQuote.blockHash
    };
    if (option.warning) selection.warning = option.warning;
    return { ...result("selected", "The selected quote is available for this form."), quote: active[index].toObject() };
}
