import { generateKeyPairSync, randomBytes } from "node:crypto";

// Shared by OAuth's first use and the app's staging transaction. Generating
// the material does not construct the protocol server or enable a listener.
export function createProtocolMaterial() {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const random = () => randomBytes(24).toString("base64url");
  return {
    jwks: {
      keys: [
        {
          ...privateKey.export({ format: "jwk" }),
          kid: random(),
          use: "sig",
          alg: "RS256",
        },
      ],
    },
    cookies: [random(), random()],
  };
}
