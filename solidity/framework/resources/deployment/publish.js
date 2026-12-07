import { readFile } from "node:fs/promises";
import { id } from "ethers";

const glossaryType = id("SPF:PARAMETER_GLOSSARY:V1");

/** publishText(type, mediaType, text) deploys and returns a finalized TextResource. */
export async function publishParameterGlossary(publishText) {
    const xml = await readFile(new URL("./parameter-glossary.xml", import.meta.url), "utf8");
    return publishText(glossaryType, "application/xml", xml.replace(/\r\n/g, "\n"));
}
