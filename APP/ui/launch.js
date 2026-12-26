(() => {
  const tvDevice = /(smart[- ]?tv|smarttv|tizen|web0s|webos|hbbtv|netcast|bravia|googletv|android[^)]*tv|aft[a-z0-9]+|fire tv|roku|appletv)/i
    .test(navigator.userAgent);
  const route = tvDevice ? "/tv" : "/";
  window.location.replace(`https://moviex.elementalhost.eu${route}`);
})();
