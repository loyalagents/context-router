// Preloaded only in the seed test's child process. Keep real catalog loading
// and replace the database boundary before the CLI imports it.
const failure = process.env.SEED_FAILURE;

class FakePrismaClient {
  constructor() {
    if (failure === "constructor") throw new Error("construction failed");
  }

  preferenceDefinition = {
    async findFirst({ where }) {
      if (failure === "query" || failure === "both") {
        throw new Error("seed query failed");
      }
      return { id: where.slug };
    },
    async update({ where }) {
      console.log("client update", where.id);
    },
  };

  user = {
    async upsert({ where }) {
      console.log("client upsert", where.email);
    },
  };

  $disconnect() {
    console.log("client disconnect");
    // A lazy thenable makes a missing await observable even on success.
    return {
      then(resolve, reject) {
        console.log("client await disconnect");
        if (failure === "disconnect" || failure === "both") {
          reject(new Error("disconnect failed"));
        } else {
          resolve();
        }
      },
    };
  }
}

const options = require("../../../src/infrastructure/prisma/prisma-client-options");
options.buildPrismaClientOptions = () => ({});
const client = require.resolve(
  "../../../src/infrastructure/prisma/generated-client",
);
const generated = require(client);
require.cache[client].exports = {
  ...generated,
  PrismaClient: FakePrismaClient,
};
