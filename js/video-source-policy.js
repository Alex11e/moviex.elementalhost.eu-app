(() => {
  function policyFor(value) {
    let url;
    try {
      url = new URL(value);
    } catch {
      return { adBlock: "none", isVoe: false, label: "" };
    }
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const isVidea = host === "videa.hu" || host.endsWith(".videa.hu");
    const isVoe = host === "voe.sx" || host.endsWith(".voe.sx");
    const parts = host.split(".");
    const domainName = parts.length >= 2 ? parts.at(-2) : parts[0];
    const genericLabel = domainName
      ? domainName.charAt(0).toUpperCase() + domainName.slice(1)
      : host;
    return {
      adBlock: isVidea ? "prefer" : "none",
      isVoe,
      label: isVidea ? "Videa" : isVoe ? "VOE" : genericLabel
    };
  }

  function applyIframePolicy(iframe, value, mode = "auto") {
    const policy = policyFor(value);
    const normalizedMode = ["on", "off", "auto"].includes(mode) ? mode : "auto";
    const effectiveAdblock = !policy.isVoe &&
      (normalizedMode === "on" || (normalizedMode === "auto" && policy.adBlock === "prefer"));
    if (effectiveAdblock) {
      iframe.sandbox = "allow-scripts allow-same-origin allow-presentation allow-forms";
    } else if (policy.isVoe) {
      iframe.sandbox = "allow-scripts allow-same-origin allow-presentation allow-forms allow-popups allow-popups-to-escape-sandbox";
    } else {
      iframe.removeAttribute("sandbox");
    }
    return { effectiveAdblock, policy };
  }

  window.moviexVideoSourcePolicy = { applyIframePolicy, policyFor };
})();
