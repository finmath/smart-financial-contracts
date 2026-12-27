import hre from "hardhat";
import { expect } from "chai";

describe("Initial ownership", function () {
    let ethers, owner, successor, cash;

    before(async function () {
        ({ ethers } = await hre.network.create());
        const [deployer, initialOwner, nextOwner] = await ethers.getSigners();
        owner = initialOwner;
        successor = nextOwner;
        cash = await ethers.deployContract("DemoToken", ["Cash", "EUR", deployer.address, 100n]);
    });

    for (const name of ["ParticipantRegistry", "ProductTermsIndications", "DemoPayment"]) {
        it(`assigns ${name} directly to the designated owner and rejects a zero owner`, async function () {
            const factory = await ethers.getContractFactory(name);
            const args = name === "DemoPayment" ? [cash.target] : [];
            await expect(factory.deploy(ethers.ZeroAddress, ...args))
                .to.be.revertedWithCustomError(factory, "OwnableInvalidOwner").withArgs(ethers.ZeroAddress);

            const contract = await factory.deploy(owner.address, ...args);
            const receipt = await contract.deploymentTransaction().wait();
            const transfers = receipt.logs.filter(log => log.eventName === "OwnershipTransferred");
            expect(transfers).to.have.length(1);
            expect([...transfers[0].args]).to.deep.equal([ethers.ZeroAddress, owner.address]);
            expect(await contract.owner()).to.equal(owner.address);

            if (name === "DemoPayment") {
                expect(await contract.oracleConfigurationVersion()).to.equal(2n);
                await contract.connect(owner).transferOwnership(successor.address);
                expect(await contract.oracleConfigurationVersion()).to.equal(3n);
            } else {
                expect(await contract.pendingOwner()).to.equal(ethers.ZeroAddress);
                if (name === "ParticipantRegistry") expect(await contract.ownershipEpoch()).to.equal(2n);
            }
        });
    }
});
