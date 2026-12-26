(() => {
  const ua = navigator.userAgent || "";
  const androidTvPlatform = /Android/i.test(ua) && (
    /TV/i.test(ua) ||
    /AFT[A-Z0-9]*|BRAVIA|SHIELD|NVIDIA|LEANBACK/i.test(ua)
  );
  const smartTvPlatform = /(smart[- ]?tv|smarttv|tizen|web0s|webos|hbbtv|netcast|bravia|googletv|aft[a-z0-9]*|fire tv|roku|appletv|leanback)/i.test(ua);
  const streamingDevicePlatform = /(chromecast|google tv|android tv|mi box|mibox|xiaomi box|nvidia shield|shield tv|amazon fire stick|fire tv stick|firetv|mag 25[02]|formuler|buzz tv|tanix|h96|max pro|onn (4k|stream)|dynalink|ti[vg]o|motorola 4k|skyworth|dune hd)/i.test(ua);
  const tvDevice = androidTvPlatform || smartTvPlatform || streamingDevicePlatform;
  const route = tvDevice ? "/tv" : "/";
  const target = `https://moviex.elementalhost.eu${route}`;

  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.classList.add(tvDevice ? "android-tv" : (/Android/i.test(ua) ? "android-phone" : "desktop-app"));
  }
  window.location.replace(target);
})();
