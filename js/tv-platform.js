(() => {
  function detect(navigatorObject) {
    const ua = typeof navigatorObject?.userAgent === "string"
      ? navigatorObject.userAgent
      : "";
    const isChromecast = /(?:chromecast|googletv|crkey|gcast|chromium\/.*\bcast\b)/i.test(ua);
    const googleTv = /google tv/i.test(ua) || isChromecast;
    const androidTv = /Android/i.test(ua) && (
      /Android TV|AFT[A-Z0-9]*|BRAVIA|SHIELD|NVIDIA|LEANBACK/i.test(ua)
    );
    const smartTv = /(smart[- ]?tv|smarttv|tizen|web0s|webos|hbbtv|netcast|bravia|fire tv|roku|appletv)/i.test(ua);
    const streamingDevice = /(mi box|mibox|xiaomi box|nvidia shield|shield tv|amazon fire stick|fire tv stick|firetv|mag 25[02]|formuler|buzz tv|tanix|h96|max pro|onn (4k|stream)|dynalink|ti[vg]o|motorola 4k|skyworth|dune hd)/i.test(ua);
    const touchPoints = Number(navigatorObject?.maxTouchPoints);
    const largeAndroidBrowser = /Android/i.test(ua) && !/Mobile/i.test(ua) &&
      (!Number.isFinite(touchPoints) || touchPoints <= 1) &&
      (Number(navigatorObject?.screen?.width) >= 1280 || Number(navigatorObject?.screen?.height) >= 720);
    const isAndroidTv = androidTv || largeAndroidBrowser;
    return {
      isTv: googleTv || isAndroidTv || smartTv || streamingDevice,
      isGoogleTv: googleTv,
      isAndroidTv,
      isChromecast
    };
  }

  window.moviexTvPlatform = { detect };
})();
