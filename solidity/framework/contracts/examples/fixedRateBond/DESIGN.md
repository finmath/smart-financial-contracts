# Factory, Emission und Kuponrechnung des Festzinsbonds

Die Factory verweist optional auf `FixedRateBondSchemas`. Dieser Vertrag beschreibt die Eingaben für unverbindliche Trade Requests und für die Emission. Bei der Erzeugung lässt der Bond Konditionen und Kuponplan durch `FixedRateBondSpec` prüfen. Er berechnet die geschuldeten Beträge und stellt sie für die Dokumentdarstellung bereit. `FixedRateBondCouponSettlement` wickelt die Kuponzahlungen ab.

## 1. Schemata für Anfrage und Emission

Anwendungen ermitteln über ERC-165, ob die Factory `IProductSchemaSource` unterstützt. Dessen `schemaProvider()` liefert die Adresse des optionalen Vertrags. Dort beschreibt `IProductSchemas.tradeRequestSchema()` die Anfrage. `IProductSchemas.deploymentSchema()` beschreibt die Emissionskonditionen samt Kuponplan. Beide liefern versioniertes JSON mit `abiInputs`, Feldbeschreibungen, festen Konventionen und Glossarverweis.

Das Bond-Schema gibt gespeicherten Käuferwünschen Vorrang. Die Anfrage enthält sechs Konditionen. Bei der Emission zu dieser Anfrage kann der Anbieter eine aktuelle Quote ausdrücklich auswählen, um weitere Felder vorzubelegen. Der Client prüft ihre Quelle, ihren Inhalt und, falls veröffentlicht, ihre Version. Ohne Auswahl greifen für offene Felder die deklarierten Feld- und Typstandards. Das Formular weist die Herkunft jedes Vorschlags und die Zulässigkeit der Aktion auf der gelesenen Blockhöhe aus. Verbindlich werden die Konditionen bei der Bestätigung im Produkt. [Felder und Lesebeispiel](README.md#trade-request-and-issuance-forms)

Die frühere partielle JSON-Ansicht verwendete eine `partId` für „Emissionsschema“. Im neuen ABI steht diese Bedeutung im Getter `deploymentSchema()`.

`IJSONRepresentableState.stateJsonTemplate()` kann technisch denselben String liefern. Die lokale Referenzschnittstelle beschreibt damit allerdings die kanonische JSON-Sicht auf den Vertragszustand. Zwei Blöcke unmittelbar vor und nach einer Emission haben dasselbe Eingabeschema. Die Antwort der Factory auf `isFactoryDeployedProduct(bond)` hat sich in der Zwischenzeit geändert und ist für die Echtheitsprüfung der Registry relevant. Eine kanonische Factory-Ansicht müsste diesen Zustand rekonstruierbar machen. Eine zusätzliche Liste aller Bonds allein für die Schemaabfrage wäre unnötiger Speicheraufwand. Wird später tatsächlich eine vollständige Factory-Darstellung gebraucht, kann sie das Deployment-Schema als Bestandteil enthalten. Der ERC-8100-Entwurf reserviert die JSON-Signaturen und definiert das XML-Bindungsprofil. [Lokale Referenzschnittstellen](../../erc8100/IRepresentableState.sol) · [ERC-8100](https://ercs.ethereum.org/ERCS/erc-8100#rationale)

Die Registry prüft die Produkt-Factory und das finalisierte Konditionentemplate. Ein produktspezifischer Encoder kann Requests und Emissionen direkt vorbereiten. Bei fehlender Erweiterung oder Provider-Adresse null meldet der generische Formular-Client `NO_PRODUCT_FORM_SCHEMA`. Um einen neuen Schema-Provider zu wählen, wird eine Factory mit der gewünschten Adresse als neue Definitionsrevision veröffentlicht. [Schema-Schnittstellen](../../smartProductFramework/productFactories/IProductSchemas.sol)

Jeder Anbieter kann über seinen Trading-Contract für eine Produktrevision eine eigene Indikation oder die eines Dritten auswählen. Die Factory gibt die kompatible Kategorie vor. Der Käufer ermittelt den Desk des gewünschten Anbieters über das Verzeichnis der Registry und kann dort die Zuordnung vor seiner Anfrage lesen. Eine neue Definitionsrevision erfordert eine neue Zuordnung durch den jeweiligen Anbieter. Das optionale ERC-165-Interface `IActiveQuotes` beschreibt die Lesefunktion und die wirtschaftlichen Einheiten. Ohne diese Fähigkeit kann der Käufer das Formular manuell ausfüllen. [Trading-Contract](../../smartProductFramework/trading/TradeableProductProgram.sol) · [Quote-Leseschnittstelle](../../smartProductFramework/productIndications/IActiveQuotes.sol)

## 2. Produktkonventionen und Glossar

`FixedRateBondSpec.sol` fasst die typisierten Produktkonventionen und die gemeinsam verwendeten Termtypen zusammen. Die Spezifikation enthält die drei fachlich benannten Skalen und die ausgewählte Zinstagekonvention als typisierten Wert. Nominalbeträge verwenden zwei Nachkommastellen, Emissions- und Rückzahlungsprozentsätze vier und der jährliche Kuponsatz ebenfalls vier. Trotz gleicher aktueller Werte bleiben die beiden Prozentskalen fachlich getrennt.

Der Bond und sein Schema beziehen diese Entscheidungen aus derselben Spezifikation. Eine einzige Zuordnung übersetzt beispielsweise den internen ICMA-Wert in den veröffentlichten Code `ICMA_ACT/ACT`. Bestehende Templates können Skalen und Konvention über `amountScale()`, `percentageScale()`, `rateScale()` und `dayCountConvention()` abfragen. Der Bond verwendet dieselbe Prozentskala für Emissionspreis und Rückzahlung.

Das XML-Glossar definiert die Bedeutung von Referenzen wie `decimal2` oder `decimal4` für Clients. Solidity verwendet die zur Übersetzungszeit bekannten Produktwerte. Der Integrationstest löst alle Referenzen aus dem ausgelieferten JSON im tatsächlichen XML auf und vergleicht ABI-Typ, Skala, Zinstagecode und zugelassene Frequenzen mit den Gettern und dem Verhalten bei der Emission. So entsteht Konsistenz ohne XML-Verarbeitung während einer Zahlung. [Produktspezifikation](FixedRateBondSpec.sol) · [Parameter-Glossar](../../../resources/deployment/parameter-glossary.xml)

## 3. Bindung an die Glossarversion

Für diese Iteration bleiben `GLOSSARY_HASH`, Ressourcentyp, Medientyp und Finalisierungsprüfung bestehen. Sie beantworten unterschiedliche Fragen. Die Finalisierung fixiert den Inhalt an dieser Adresse. Der Ressourcentyp bezeichnet seine Rolle. Der im Code von `FixedRateBondSchemas` festgelegte Hash prüft zusätzlich, dass die übergebene Adresse auf genau die für diese Implementierung geprüften XML-Bytes zeigt. Eine andere Adresse mit identischem Inhalt darf verwendet werden.

Für eine spätere Iteration ist eine zweite Vertrauensentscheidung möglich. Der Schema-Provider könnte bei der Konstruktion eine freigegebene, finalisierte Ressource akzeptieren und deren eigenen Hash zusammen mit der Adresse unveränderlich übernehmen. Dann könnte dieselbe Implementierung des Providers auch mit einem erweiterten Glossar deployt werden. Der Herausgeber der Produktdefinition müsste in diesem Fall sicherstellen, dass vorhandene Definitionen wie `decimal2` weiterhin exakt die erwartete Bedeutung haben. Ein Ressourcentyp allein garantiert das nicht.

## 4. Factory-Code und EVM-Vertragserzeugung

Die frühere Factory enthielt mit `new FixedRateBond(...)` den Erzeugungscode des Bonds in ihrem **Laufzeitbytecode**. Dazu gehört der Bond-Konstruktor. Die Länge der konkreten Transaktions-Payload beeinflusst Decodierkosten und Speicherbedarf für den Kuponplan. Das Limit für den auszuliefernden Factory-Code gilt schon vor der ersten Emission. [Erzeugung von Verträgen in Solidity](https://docs.soliditylang.org/en/latest/contracts.html#creating-contracts) · [Größenlimit nach EIP-170](https://eips.ethereum.org/EIPS/eip-170)

Vergleichsbuilds aus demselben Hardhat-Compilereingang mit Solidity 0.8.26, Shanghai, `viaIR` und einem Optimizer-Lauf. Angegeben sind Bytes Laufzeitcode. Das Limit gilt für jeden Vertrag und jede extern deployte Library einzeln.

| Variante | Factory | Weitere relevante Größe | Ergebnis |
|---|---:|---|---|
| Ausgangsstand mit externer Deployment-Library | 21.892 | 2.684 Byte Reserve in der Factory | deploybar |
| Nur JSON-Funktion in die Factory eingebettet | 25.072 | Initialisierung weiterhin extern | 496 Byte über dem Limit |
| Nur Initialisierung in den Bond-Konstruktor eingebettet | 25.072 | Erzeugungscode des Bonds wächst von 19.709 auf 22.889 Byte | 496 Byte über dem Limit |
| JSON und Initialisierung eingebettet | 28.252 | `new FixedRateBond` weiterhin in der Factory | 3.676 Byte über dem Limit |
| Nur die Vertragserzeugung extern verlinkt | 5.441 | Erzeugungs-Library 23.448 Byte, 1.128 Byte Reserve | beide deploybar nach Größe |

Das JSON entsteht im optionalen Schema-Provider, dessen Adresse die Bond-Factory bei ihrer Erzeugung übernimmt. Der Bond-Konstruktor decodiert die Payload einmal und ruft `FixedRateBondSpec.validate(payload, block.timestamp)` auf. Die Spezifikation prüft unter anderem die Teilbarkeit des Gesamtnominals durch die Stückelung, die Reihenfolge der Emissionsdaten und den lückenlosen Anschluss der Kuponperioden an die Referenztermine. Der explizite Zeitparameter erlaubt eine zustandsfreie Prüfung von Fälligkeit und Zahlungsfenstern. Der Bond speichert die geprüften Perioden und berechnet den Konditionenhash unter Einbeziehung seiner eigenen Adresse. Die extern verlinkte Library `FixedRateBondCreator` kapselt den Erzeugungscode für `new FixedRateBond(...)`.

Die Erzeugungs-Library läuft per `DELEGATECALL` im Kontext der Factory. Damit bleibt die Factory aus Sicht des neuen Bonds der Erzeuger. Das ist fachlich relevant, weil der Bond `productFactory = msg.sender` setzt und der Konditionenhash die eigene Bond-Adresse enthält. Ein eigenständiger Deployer mit gewöhnlichem externem Aufruf hätte eine andere Absendersemantik. Beide Varianten mit extern verlinktem Code verwenden reguläre Solidity-Mechanismen. [AbstractProduct](../../smartProductFramework/products/AbstractProduct.sol) · [Solidity-Libraries](https://docs.soliditylang.org/en/latest/contracts.html#libraries)

Für das Deployment werden die Adressen von `ProductLib`, `FixedRateBondSpec` und `FixedRateBondCouponSettlement` in den Creator verlinkt. Die Factory wird anschließend mit dessen Adresse verlinkt. Die externe reine Funktion `FixedRateBondSpec.validate` hält den Code für die Emissionsprüfung aus dem Erzeugungscode des Bonds heraus. Es fällt ein Library-Aufruf pro Emission an. Mehrere Factories derselben Implementierung können auf derselben Chain denselben Creator und damit dieselbe bereitgestellte Prüfbibliothek verwenden. [Deployment im Beispiel](README.md#components-and-scope)

Die obige Tabelle zeigt die isolierten Compiler-Versuche vor der Umstellung der Factory-Schnittstelle und der Kuponrechnung.

## 5. Ein Aufruf für die Kuponberechnung

`CouponMath.amountPerUnit(principal, rate, rateScale, convention, period)` ist eine reine Funktion. Sie bekommt die Stückelung in kleinster Währungseinheit, den annualisierten Satz in Prozent, dessen Dezimalskala, die typisierte Day-Count-Konvention und eine Zinsperiode. `period` enthält unadjustierten Anfang und Ende sowie die für ICMA benötigten Referenzdaten und Frequenz. Beim aktuellen Bond ist das Referenzende das unadjustierte Periodenende. Der tatsächliche Zahlungstag steuert ausschließlich die Fälligkeit.

| Konvention | Zähler der Jahresfraktion | Nenner |
|---|---|---|
| ACT/360 | Tatsächliche Kalendertage der Zinsperiode | 360 |
| ACT/365 Fixed | Tatsächliche Kalendertage der Zinsperiode | 365, auch im Schaltjahr |
| ACT/ACT ICMA innerhalb einer Referenzperiode | Tatsächliche Kalendertage der Zinsperiode | Tage der regulären Referenzperiode × Kuponfrequenz |

Die Library prüft die für die gewählte Konvention benötigten Daten, bildet die Jahresfraktion als ganzzahligen Bruch und berechnet den abgerundeten Betrag pro Stückelung. Für einen skalierten Prozentsatz gilt `floor(principal × rate × Zähler / (100 × 10^rateScale × Nenner))`. Der Rechenweg erhält die Zwischenpräzision bis zu dieser Rundung. Die tatsächlichen Tage werden aus UTC-Kalenderdaten abgeleitet. Durch vollständige Referenzdaten kann die generische Schnittstelle auch kurze Perioden ausdrücken. Für lange ICMA-Stubs wären mehrere Referenzperioden erforderlich. Der Festzinsbond bietet weiterhin nur sein bisheriges ICMA-Profil mit regulären Perioden und gegebenenfalls kurzer erster Periode an. [Aktuelle Rechenregeln](../../smartProductFramework/products/CouponMath.sol)

Der Compiler bettet `CouponMath.amountPerUnit` in den Bond ein. Kuponabfragen und die Berechnung des Zahlungsanspruchs verwenden damit den lokalen Rechencode. `couponSchedule()` zeigt den gerundeten Kupon pro Stück. `couponAmount(index)` multipliziert ihn mit der Stückzahl und liefert den geschuldeten Betrag auch für die Zahlungsanforderung. Im Testvektor ergeben drei Stücke mit je 206 kleinsten Währungseinheiten insgesamt 618. Eine Berechnung auf dem Gesamtnominal ergäbe 619. [Kupon-Testvektoren](../../../test/CouponMath.t.sol)

`FixedRateBondCouponSettlement` prüft die Zahlungsanforderung, ordnet die Payment-ID dem Kupon zu und verarbeitet die Rückmeldungen des Zahlungsmoduls. Bei Erfolg oder Fehlschlag verifiziert sie den freigegebenen Schlüssel und hält das Ergebnis im Zahlungsstatus fest. Der Bond führt den ERC-6123-Handschlag und stellt Dokumentstatus, Zahlungsfrequenz und Zustandsversion bereit. [Kuponabwicklung](FixedRateBondCouponSettlement.sol) · [Festzinsbond](FixedRateBond.sol)

## 6. Gemeinsame Termtypen und Abnahme

Die drei Structs in `FixedRateBondSpec.sol` beschreiben Konditionen, Perioden und das äußere Payload-Tupel. Für Encoder sind die Feldreihenfolge, ABI-Breiten und das dynamische Perioden-Array entscheidend. [Termtypen und Emissionsregeln](FixedRateBondSpec.sol)

Für die Abnahme des finalen Stands gelten fünf Kriterien.

1. Ein Client liest Registry, Factory-Adresse des Schema-Providers, Schema und Glossar. Die daraus encodierte Payload entspricht dem bisherigen Referenzencoder und erzeugt über `createProduct` einen Bond mit denselben Konditionen und Perioden.
2. Der Bond nennt die richtige Factory, die Registry bestätigt seine Herkunft, und der Konditionenhash stimmt mit der unabhängigen Berechnung für die tatsächlich erzeugte Bond-Adresse überein. Der ERC-6123-Handschlag bestätigt den daraus gebildeten Vereinbarungshash einschließlich Legal Documentation, Asset-Token und Zahlungsmodul.
3. Schema, öffentliche Konventions-Getter und Glossar stimmen überein. Eine Ressource mit abweichenden Bytes oder falschem Typ scheitert beim Deployment von `FixedRateBondSchemas`. Mehrere Factories können denselben Schema-Provider verwenden.
4. Der Settlementbetrag entspricht sowohl `couponAmount(index)` als auch dem Stückbetrag aus `couponSchedule()` multipliziert mit der Stückzahl. Die Tests decken reguläre und kurze ICMA-Perioden, die beiden festen Nenner, Schaltjahr, ungültige Referenzdaten, große Eingaben und Rundung pro Stück ab.
5. Factory, Creator und Bond lassen sich unter den normalen EVM-Größenlimits deployen. Ein Größen- und Gasvergleich mit identischen Eingaben dokumentiert den Aufwand der Architektur.

### Vertragsgrößen mit optionalem Schema-Provider

Im Framework-Build mit Solidity 0.8.26 hat die `FixedRateBondFactory` 1.935 Byte Laufzeitcode. Der wiederverwendbare `FixedRateBondSchemas` enthält weitere 8.838 Byte und wird nur für die generischen Formulare benötigt. Der Creator hat 23.239 Byte, die einzelne Bond-Instanz 19.268 Byte.

### Historische Vertragsgrößen vor Einführung des Schema-Providers

Der damalige Build mit Solidity 0.8.26 enthielt die beiden Schemata im Laufzeitcode der Factory.

| Vertrag | Byte |
|---|---:|
| `FixedRateBondFactory` mit Anfrage- und Emissionsschema | 10.234 |
| `FixedRateBondCreator` | 23.237 |
| `FixedRateBondSpec` | 3.150 |
| `FixedRateBond` | 19.266 |
| `FixedRateBondCouponSettlement` | 3.144 |

Mit eingebetteter Emissionsprüfung erreichte der Creator im Vergleichsbuild 25.142 Byte. Die Verlinkung von `FixedRateBondSpec.validate` lässt ihm 1.339 Byte Reserve. Der Bond-Konstruktor ruft diese Funktion einmal je Emission auf.

### Historische Messwerte vor der Trennung der Kuponabwicklung

Beide Durchläufe verwenden die lokale Hardhat-Chain mit aktiven Größenlimits. Gemessen wurde die direkte Emission über `TradingContract.issueProduct` nach Aufbau derselben Demo mit zwei Kuponperioden. Der Hash der ABI-Payload war in beiden Fällen `0x4fc10578c663ff5ed75034131031ea7189a738bb296c4eb32743034bc3a2b04b`. Deployment und Emission sind Gaswerte aus Transaktionsbelegen. Beim lesenden Schemaabruf wurde `estimateGas` verwendet.

| Messung | Vor dem Umbau | Mit Creator und direktem Schema |
|---|---:|---:|
| Factory, Laufzeitcode in Byte | 21.892 | 6.588 |
| Externe Deployment-Library bzw. Creator, Laufzeitcode in Byte | 8.799 | 23.477 |
| Emittierter Bond, Laufzeitcode in Byte | 17.735 | 17.735 |
| Factory-Deployment, Gas | 4.816.228 | 1.530.532 |
| Erstdeployment von Factory und drei verlinkten Libraries zusammen, Gas | 9.710.061 | 9.654.676 |
| Schemaabruf, geschätztes Gas | 72.219 | 67.262 |
| Emission eines weiteren Bonds mit zwei Kuponperioden, Gas | 3.901.266 | 3.895.761 |

Die damalige Erstbereitstellung umfasste `ProductLib`, die frühere `FixedRateBondLib`, die jeweilige Erzeugungs- oder Deployment-Library und die Factory. Gemeinsam verwendete Infrastruktur wie Registry und Glossar war in beiden Spalten ausgeklammert. In diesem Vergleich hatte der Creator 1.099 Byte Reserve bis zum Größenlimit für Laufzeitcode.
