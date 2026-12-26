(function (global) {
  function decodeBase64Url(value) {
    const base64 = String(value).replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }

  function encodeBase64Url(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let index = 0; index < bytes.length; index++) binary += String.fromCharCode(bytes[index]);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }

  function prepareOptions(options) {
    const publicKey = { ...options, challenge: decodeBase64Url(options.challenge) };
    if (options.user) publicKey.user = { ...options.user, id: decodeBase64Url(options.user.id) };
    for (const key of ["allowCredentials", "excludeCredentials"]) {
      if (Array.isArray(options[key])) {
        publicKey[key] = options[key].map((credential) => ({ ...credential, id: decodeBase64Url(credential.id) }));
      }
    }
    return publicKey;
  }

  function serializeCredential(credential, operation) {
    if (!credential) throw new Error("A passkey műveletet megszakítottad.");
    const response = { clientDataJSON: encodeBase64Url(credential.response.clientDataJSON) };
    if (operation === "create") {
      response.attestationObject = encodeBase64Url(credential.response.attestationObject);
      if (typeof credential.response.getTransports === "function") response.transports = credential.response.getTransports();
    } else {
      response.authenticatorData = encodeBase64Url(credential.response.authenticatorData);
      response.signature = encodeBase64Url(credential.response.signature);
      if (credential.response.userHandle) response.userHandle = encodeBase64Url(credential.response.userHandle);
    }
    return {
      id: credential.id,
      rawId: encodeBase64Url(credential.rawId),
      type: credential.type,
      response,
      clientExtensionResults: credential.getClientExtensionResults()
    };
  }

  async function create(options) {
    if (!global.navigator.credentials || typeof global.navigator.credentials.create !== "function") {
      throw new Error("Ez a böngésző nem támogatja a passkey létrehozását.");
    }
    const credential = await global.navigator.credentials.create({ publicKey: prepareOptions(options) });
    return serializeCredential(credential, "create");
  }

  async function authenticate(options) {
    if (!global.navigator.credentials || typeof global.navigator.credentials.get !== "function") {
      throw new Error("Ez a böngésző nem támogatja a passkey használatát.");
    }
    const credential = await global.navigator.credentials.get({ publicKey: prepareOptions(options) });
    return serializeCredential(credential, "get");
  }

  global.MovieXPasskey = Object.freeze({
    isSupported: Boolean(global.PublicKeyCredential && global.navigator.credentials),
    create,
    authenticate
  });
})(window);
