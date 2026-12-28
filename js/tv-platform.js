(() => {
  function detect(navigatorObject) {
    const ua = typeof navigatorObject?.userAgent === "string"
      ? navigatorObject.userAgent
      : "";
    const googleTv = /(google tv|chromecast|googletv)/i.test(ua);
    const androidTv = /Android/i.test(ua) && (
      /Android TV|AFT[A-Z0-9]*|BRAVIA|SHIELD|NVIDIA|LEANBACK/i.test(ua)
    );
    const smartTv = /(smart[- ]?tv|smarttv|tizen|web0s|webos|hbbtv|netcast|bravia|fire tv|roku|appletv)/i.test(ua);
    const streamingDevice = /(mi box|mibox|xiaomi box|nvidia shield|shield tv|amazon fire stick|fire tv stick|firetv|mag 25[02]|formuler|buzz tv|tanix|h96|max pro|onn (4k|stream)|dynalink|ti[vg]o|motorola 4k|skyworth|dune hd)/i.test(ua);
    return {
      isTv: googleTv || androidTv || smartTv || streamingDevice,
      isGoogleTv: googleTv,
      isAndroidTv: androidTv
    };
  }

  window.moviexTvPlatform = { detect };
})();
