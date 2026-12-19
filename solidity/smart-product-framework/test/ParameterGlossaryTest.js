import { readFile } from "node:fs/promises";
import { expect } from "chai";
import { DOMParser } from "@xmldom/xmldom";
import { AbiCoder, ParamType } from "ethers";

describe("Deployment parameter glossary", function () {
    it("resolves every ID uniquely and encodes every choice with its declared ABI type", async function () {
        const source = await readFile(new URL("../resources/deployment/parameter-glossary.xml", import.meta.url), "utf8");
        const glossary = new DOMParser().parseFromString(source, "application/xml").documentElement;
        const entries = Array.from(glossary.childNodes).filter(node => node.nodeType === 1);
        const ids = new Set();
        const abi = AbiCoder.defaultAbiCoder();

        expect(glossary.tagName).to.equal("parameterGlossary");
        expect(glossary.getAttribute("version")).to.equal("1");
        expect(entries).not.to.be.empty;
        for (const entry of entries) {
            const id = entry.getAttribute("id");
            const abiType = entry.getAttribute("abiType");
            expect(id).to.match(/^[a-z][A-Za-z0-9]*$/);
            expect(ids.has(id), id).to.equal(false);
            ids.add(id);
            expect(ParamType.from(abiType).type, id).to.equal(abiType);

            if (entry.tagName === "type") {
                expect(entry.getAttribute("kind"), id).to.be.a("string").and.not.empty;
                if (entry.getAttribute("kind") === "decimal") {
                    expect(abiType, id).to.match(/^u?int256$/);
                    expect(entry.getAttribute("scale"), id).to.match(/^[0-9]+$/);
                }
            } else {
                expect(entry.tagName, id).to.equal("codeList");
                const options = Array.from(entry.getElementsByTagName("option"));
                expect(options, id).not.to.be.empty;
                const encoded = options.map(option => {
                    expect(option.getAttribute("label"), id).to.be.a("string").and.not.empty;
                    expect(option.getAttribute("value"), id).to.be.a("string").and.not.empty;
                    return abi.encode([abiType], [option.getAttribute("value")]);
                });
                expect(new Set(encoded).size, id).to.equal(options.length);
            }
        }
    });
});
