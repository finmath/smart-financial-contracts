import { readFile } from "node:fs/promises";
import { id } from "ethers";

const glossaryType = id("SPF:PARAMETER_GLOSSARY:V1");

/** publishText(type, mediaType, text) deploys and returns a finalized TextResource. */
export async function publishParameterGlossary(publishText) {
    const xml = await readFile(new URL("../resources/deployment/parameter-glossary.xml", import.meta.url), "utf8");
    return publishText(glossaryType, "application/xml", xml.replace(/\r\n/g, "\n"));
}

/** Publishes the FX state fragment referenced by the shared product definition. */
export async function publishFxSpotTerms(publishText, factory) {
    const xml = await readFile(new URL("./fx-spot-trade-terms.xml", import.meta.url), "utf8");
    return publishText(await factory.productTermsTemplateResourceType(), "application/xml", xml);
}

/** Publishes the example FX stylesheet for a participant to select on its offering. */
export async function publishFxSpotExampleDocumentation(publishText) {
    const source = new URL("../products/fx-spot-trade/resources/fx-spot-trade-documentation.xslt", import.meta.url);
    const xslt = await readFile(source, "utf8");
    return publishText(id("SPF:FX_SPOT_TRADE:LEGAL_DOCUMENTATION:V1"), "application/xslt+xml", xslt);
}
