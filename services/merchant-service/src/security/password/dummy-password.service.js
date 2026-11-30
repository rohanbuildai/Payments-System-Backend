const crypto = require("crypto");
const { hashPassword } = require("./password.service");

let dummyPasswordHash = null;

const initializeDummyPasswordHash = async () => {

    if (dummyPasswordHash) {
        return;
    }

    const dummyPassword = crypto.randomBytes(32).toString("base64url");

    dummyPasswordHash = await hashPassword(dummyPassword);
};

const getDummyPasswordHash = () => {
    if (!dummyPasswordHash) {
        throw new Error("Dummy password hash has not been initialized");
    }

    return dummyPasswordHash;
};

module.exports = {
    initializeDummyPasswordHash,
    getDummyPasswordHash
};
