import { DOMParser } from "@xmldom/xmldom";
import { AbiCoder, ParamType } from "ethers";
import { loadProductFormContext } from "./productFormContext.js";

const abi = AbiCoder.defaultAbiCoder();

// Field paths are relative to the single outer payload tuple. [] describes one repeated row.
function* leaves(type, path) {
    if (type.baseType === "array") {
        yield* leaves(type.arrayChildren, path + "[]");
    } else if (type.baseType === "tuple") {
        for (const component of type.components) {
            yield* leaves(component, path ? path + "." + component.name : component.name);
        }
    } else {
        yield [path, type.type];
    }
}

function glossaryTypes(xml) {
    const root = new DOMParser().parseFromString(xml, "application/xml").documentElement;
    if (root.tagName !== "parameterGlossary") throw new Error("Expected an XML parameter glossary");
    return new Map(Array.from(root.childNodes).filter(node => node.nodeType === 1)
        .map(node => [node.getAttribute("id"), node]));
}

function fieldValue(field, type, options, typeDefaults, context) {
    const candidates = (field.sources ?? []).map(({ path, scale }) => {
        const value = path.split(".").reduce((object, key) =>
            object != null && Object.hasOwn(object, key) ? object[key] : undefined, context);
        return { source: path, scale, value };
    });
    candidates.push({ source: "field.default", value: field.default },
        { source: "typeDefaults." + field.typeRef, value: typeDefaults[field.typeRef] });
    const candidate = candidates.find(({ value }) => value != null);
    if (!candidate) return { value: null, source: null };

    const { source, scale } = candidate;
    let value = candidate.value;
    const abiType = type.getAttribute("abiType");
    try {
        if (scale !== undefined) {
            const target = Number(type.getAttribute("scale"));
            if (!type.hasAttribute("scale") || !Number.isInteger(scale) || scale < 0 || scale > 77 ||
                !Number.isInteger(target) || target < 0 || target > 77) {
                throw new Error("Invalid decimal scale");
            }
            const factor = 10n ** BigInt(Math.abs(target - scale));
            const raw = BigInt(value);
            if (scale > target && raw % factor !== 0n) throw new Error("Value exceeds the field's decimal precision");
            value = target < scale ? raw / factor : raw * factor;
        }
        if (abiType === "bool") {
            if (![true, false, "true", "false"].includes(value)) throw new Error("Invalid boolean");
            value = value === true || value === "true";
        }
        if (type.getAttribute("kind") === "date" && BigInt(value) % 86400n !== 0n) {
            throw new Error("Date must be midnight UTC");
        }
        if (options && !options.some(option => option.value === String(value))) throw new Error("Value is outside the allowed options");
        abi.encode([abiType], [value]);
        return { value: typeof value === "boolean" ? value : String(value), source };
    } catch (error) {
        // Show an unusable suggestion explicitly. Substituting par or rounding a quote would change its price.
        return { value: null, source, issue: error.shortMessage ?? error.message };
    }
}

/** JSON-ready field metadata and editable initial values, in the order used by the ABI encoder. */
export function resolveProductFields(schema, glossaryXml, context = {}) {
    if (schema.schemaVersion !== 1) throw new Error("Unsupported product schema version");
    if (schema.abiInputs.length === 0) return {};
    const types = glossaryTypes(glossaryXml);
    const inputs = schema.abiInputs.map(input => ParamType.from(input));
    const fields = [];
    for (const input of inputs) {
        const path = inputs.length === 1 && input.baseType === "tuple" ? "" : input.name;
        for (const [name, abiType] of leaves(input, path)) {
            const field = schema.fields[name];
            const type = types.get(field?.typeRef);
            if (!type || type.getAttribute("abiType") !== abiType) throw new Error("Missing or incompatible field definition: " + name);
            const attributes = Object.fromEntries(Array.from(type.attributes)
                .filter(attribute => attribute.name !== "id").map(attribute => [attribute.name, attribute.value]));
            const options = type.tagName === "codeList" ? Array.from(type.getElementsByTagName("option"),
                option => ({ value: option.getAttribute("value"), label: option.getAttribute("label") }))
                .filter(option => !field.allowedValues || field.allowedValues.some(value => String(value) === option.value))
                : undefined;
            const resolved = fieldValue(field, type, options, schema.typeDefaults ?? {}, context);
            if (resolved.source?.startsWith("quote.") && context.quoteReference) resolved.quoteReference = context.quoteReference;
            if (resolved.source?.startsWith("request.") && context.requestReference) resolved.requestReference = context.requestReference;
            fields.push([name, {
                ...attributes, ...field, kind: attributes.kind ?? "codeList", required: true,
                ...(options && { options }), ...resolved
            }]);
        }
    }
    return Object.fromEntries(fields);
}

/** Reads the definition, sources and glossary at one block height. Values use raw ABI units. */
export async function loadProductForm(params) {
    const { schema, glossaryXml, context, definitionVersion, ...snapshot } = await loadProductFormContext(params);
    return { ...snapshot, version: String(definitionVersion), schema, fields: resolveProductFields(schema, glossaryXml, context) };
}
