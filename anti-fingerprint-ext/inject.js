(function () {
  'use strict';

  /* ========== 1. WebRTC IP 泄露防护（原有功能） ========== */
  const origRTCPeerConnection = window.RTCPeerConnection || window.webkitRTCPeerConnection;
  if (origRTCPeerConnection) {
    // 正则：精准匹配常见内网 IP 格式 (192.168.x.x, 10.x.x.x, 172.16-31.x.x, 127.x.x.x)
    const lanIpRegex = /(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|127\.\d{1,3}\.\d{1,3}\.\d{1,3})/g;
    const dummyMDNS = '00000000-0000-0000-0000-000000000000.local';

    // 清理 Candidate 字符串中的内网/真实 IP
    function cleanCandidateStr(candidateStr) {
      if (!candidateStr) return candidateStr;
      if (candidateStr.includes('typ host')) {
        return candidateStr.replace(lanIpRegex, dummyMDNS);
      }
      return candidateStr;
    }

    // 清理 SDP 报文中的 IP 泄露信息
    function cleanSDP(sdp) {
      if (!sdp) return sdp;
      return sdp.replace(lanIpRegex, dummyMDNS);
    }

    // 重构 RTCPeerConnection，保留 API 完整度 (确保检测显示 True)
    const ProxiedRTCPeerConnection = function (config, constraints) {
      const pc = new origRTCPeerConnection(config, constraints);

      // 拦截 onicecandidate 回调，脱敏发给网页的 candidate 数据
      let userOnIceCandidate = null;
      Object.defineProperty(pc, 'onicecandidate', {
        get: () => userOnIceCandidate,
        set: (fn) => {
          userOnIceCandidate = fn;
          pc.addEventListener('icecandidate', (event) => {
            if (event.candidate && event.candidate.candidate) {
              const cleaned = cleanCandidateStr(event.candidate.candidate);
              const newCandidate = new RTCIceCandidate({
                candidate: cleaned,
                sdpMid: event.candidate.sdpMid,
                sdpMLineIndex: event.candidate.sdpMLineIndex
              });
              if (userOnIceCandidate) {
                userOnIceCandidate.call(pc, new Proxy(event, {
                  get(target, prop) {
                    return prop === 'candidate' ? newCandidate : Reflect.get(target, prop);
                  }
                }));
              }
            } else if (userOnIceCandidate) {
              userOnIceCandidate.call(pc, event);
            }
          });
        }
      });

      // 拦截 createOffer (SDP 协商)
      const origCreateOffer = pc.createOffer;
      pc.createOffer = function () {
        return origCreateOffer.apply(this, arguments).then((offer) => {
          if (offer && offer.sdp) {
            return new RTCSessionDescription({
              type: offer.type,
              sdp: cleanSDP(offer.sdp)
            });
          }
          return offer;
        });
      };

      // 拦截 createAnswer (SDP 协商)
      const origCreateAnswer = pc.createAnswer;
      pc.createAnswer = function () {
        return origCreateAnswer.apply(this, arguments).then((answer) => {
          if (answer && answer.sdp) {
            return new RTCSessionDescription({
              type: answer.type,
              sdp: cleanSDP(answer.sdp)
            });
          }
          return answer;
        });
      };

      return pc;
    };

    // 继承原型关系，保证 'RTCPeerConnection' in window 判定为 True
    ProxiedRTCPeerConnection.prototype = origRTCPeerConnection.prototype;
    window.RTCPeerConnection = ProxiedRTCPeerConnection;
    if (window.webkitRTCPeerConnection) {
      window.webkitRTCPeerConnection = ProxiedRTCPeerConnection;
    }
  }

  /* ========== 2. Canvas 像素级噪声（原有功能） ========== */
  const getRandomOffset = () => (Math.random() < 0.5 ? -1 : 1);
  const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
  CanvasRenderingContext2D.prototype.getImageData = function () {
    const imageData = origGetImageData.apply(this, arguments);
    if (imageData.data.length > 0) {
      imageData.data[0] = Math.min(255, Math.max(0, imageData.data[0] + getRandomOffset()));
    }
    return imageData;
  };

  const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
  HTMLCanvasElement.prototype.toDataURL = function () {
    const ctx = this.getContext('2d');
    if (ctx) {
      ctx.fillStyle = 'rgba(0,0,0,0.01)';
      ctx.fillRect(0, 0, 1, 1);
    }
    return origToDataURL.apply(this, arguments);
  };

  /* ========== 3. 系统语言伪装 ========== */
  const SPOOF_LANG = 'en-US';
  const SPOOF_LANGS = Object.freeze(['en-US', 'en']);
  const defineNav = (prop, getter) => {
    try { Object.defineProperty(navigator, prop, { get: getter, configurable: true }); } catch (e) {}
  };
  defineNav('language', () => SPOOF_LANG);
  defineNav('languages', () => SPOOF_LANGS);

  /* ========== 4. 时区伪装（统一上报为 UTC） ========== */
  const SPOOF_TZ = 'UTC';
  const SPOOF_TZ_OFFSET = 0; // getTimezoneOffset() 的返回值（分钟），UTC 为 0
  const origGetTZOffset = Date.prototype.getTimezoneOffset;
  const origToString = Date.prototype.toString;
  const origToTimeString = Date.prototype.toTimeString;
  const origToDateString = Date.prototype.toDateString;
  const origToLocaleString = Date.prototype.toLocaleString;
  const origToLocaleDateString = Date.prototype.toLocaleDateString;
  const origToLocaleTimeString = Date.prototype.toLocaleTimeString;
  const GMT_RE = /GMT[+-]\d{4}(?:\s*\([^)]*\))?$/;
  const TZ_LABEL = (() => {
    const sign = SPOOF_TZ_OFFSET <= 0 ? '+' : '-';
    const abs = Math.abs(SPOOF_TZ_OFFSET);
    const base = 'GMT' + sign + String(Math.floor(abs / 60)).padStart(2, '0') + String(abs % 60).padStart(2, '0');
    return SPOOF_TZ_OFFSET === 0 ? base + ' (Coordinated Universal Time)' : base;
  })();

  // 生成一个"墙钟时间 = 原时刻在伪装时区的墙钟时间"的时间戳，
  // 复用原生格式化输出，仅替换其中的 GMT 偏移标签
  function shiftedDate(d) {
    return new Date(d.getTime() + (origGetTZOffset.call(d) - SPOOF_TZ_OFFSET) * 60000);
  }

  function forceTZOpts(opts) {
    if (opts && opts.timeZone !== undefined && opts.timeZone !== null) return opts; // 页面显式指定时区则保留
    return Object.assign({}, opts, { timeZone: SPOOF_TZ });
  }

  try {
    Date.prototype.getTimezoneOffset = function () { return SPOOF_TZ_OFFSET; };
    Date.prototype.toString = function () { return origToString.call(shiftedDate(this)).replace(GMT_RE, TZ_LABEL); };
    Date.prototype.toTimeString = function () { return origToTimeString.call(shiftedDate(this)).replace(GMT_RE, TZ_LABEL); };
    Date.prototype.toDateString = function () { return origToDateString.call(shiftedDate(this)); };
    Date.prototype.toLocaleString = function (l, o) { return origToLocaleString.call(this, l, forceTZOpts(o)); };
    Date.prototype.toLocaleDateString = function (l, o) { return origToLocaleDateString.call(this, l, forceTZOpts(o)); };
    Date.prototype.toLocaleTimeString = function (l, o) { return origToLocaleTimeString.call(this, l, forceTZOpts(o)); };

    // 本地时间分量方法映射为 UTC 版本（伪装为 UTC 时语义完全等价，保证各读取口径一致）
    const LOCAL_AS_UTC = [
      ['getFullYear', 'getUTCFullYear'], ['getMonth', 'getUTCMonth'], ['getDate', 'getUTCDate'],
      ['getDay', 'getUTCDay'], ['getHours', 'getUTCHours'], ['getMinutes', 'getUTCMinutes'],
      ['getSeconds', 'getUTCSeconds'], ['getMilliseconds', 'getUTCMilliseconds'],
      ['setFullYear', 'setUTCFullYear'], ['setMonth', 'setUTCMonth'], ['setDate', 'setUTCDate'],
      ['setHours', 'setUTCHours'], ['setMinutes', 'setUTCMinutes'], ['setSeconds', 'setUTCSeconds'],
      ['setMilliseconds', 'setUTCMilliseconds']
    ];
    LOCAL_AS_UTC.forEach(([local, utc]) => {
      const orig = Date.prototype[utc];
      Date.prototype[local] = function () { return orig.apply(this, arguments); };
    });
  } catch (e) {}

  // Intl.DateTimeFormat：默认时区强制 UTC，resolvedOptions 返回伪装值
  try {
    const OrigDTF = Intl.DateTimeFormat;
    const realDefaultLocale = new OrigDTF().resolvedOptions().locale;
    function PatchedDTF(locale, options) {
      if (!options || options.timeZone === undefined) {
        options = Object.assign({}, options, { timeZone: SPOOF_TZ });
      }
      return new OrigDTF(locale, options);
    }
    PatchedDTF.prototype = OrigDTF.prototype;
    PatchedDTF.supportedLocalesOf = function () { return OrigDTF.supportedLocalesOf.apply(OrigDTF, arguments); };
    Intl.DateTimeFormat = PatchedDTF;

    const origRO = Intl.DateTimeFormat.prototype.resolvedOptions;
    Intl.DateTimeFormat.prototype.resolvedOptions = function () {
      const ro = origRO.call(this);
      if (ro) {
        if (ro.timeZone) ro.timeZone = SPOOF_TZ;
        if (ro.locale && ro.locale === realDefaultLocale) ro.locale = SPOOF_LANG;
      }
      return ro;
    };
  } catch (e) {}

  /* ========== 5. 字体指纹防护 ========== */
  const FIXED_FONT_FAMILY = 'Arial, sans-serif';

  try {
    // document.fonts.check 恒返回 true，探测"某字体是否存在"结果全一致
    if (window.FontFaceSet && FontFaceSet.prototype.check) {
      FontFaceSet.prototype.check = function () { return true; };
    }
  } catch (e) {}

  try {
    // Local Font Access API 返回空列表，防止枚举全部本地字体
    if (typeof window.queryLocalFonts === 'function') {
      window.queryLocalFonts = function () { return Promise.resolve([]); };
    }
  } catch (e) {}

  // Canvas 字体设置统一映射为固定字体族（保留字号/粗细/行高），
  // 使"用 measureText 宽度差异枚举字体"的检测失效
  const FONT_RE = /^([\s\S]*?\d+(?:\.\d+)?(?:px|pt|em|rem|%)(?:\s*\/\s*[\d.]+)?)(\s+)(.+)$/;
  function patchCtxFont(proto) {
    const desc = Object.getOwnPropertyDescriptor(proto, 'font');
    if (!desc || !desc.get || !desc.set) return;
    Object.defineProperty(proto, 'font', {
      configurable: true,
      enumerable: true,
      get: function () { return desc.get.call(this); },
      set: function (v) {
        let s = String(v);
        const m = s.match(FONT_RE);
        if (m) s = m[1] + m[2] + FIXED_FONT_FAMILY;
        desc.set.call(this, s);
      }
    });
  }
  try { patchCtxFont(CanvasRenderingContext2D.prototype); } catch (e) {}
  try { if (window.OffscreenCanvasRenderingContext2D) patchCtxFont(OffscreenCanvasRenderingContext2D.prototype); } catch (e) {}

  /* ========== 6. 屏幕 / 平台 / 硬件伪装 ========== */
  const spoofScreen = { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, colorDepth: 24, pixelDepth: 24 };
  Object.keys(spoofScreen).forEach((k) => {
    try { Object.defineProperty(screen, k, { get: () => spoofScreen[k], configurable: true }); } catch (e) {}
  });
  try { Object.defineProperty(window, 'devicePixelRatio', { get: () => 1, configurable: true }); } catch (e) {}

  // 平台与真实 UA 保持同一品牌，避免交叉比对发现矛盾
  const ua = navigator.userAgent;
  const spoofPlatform = /Windows/i.test(ua) ? 'Win32'
    : /Macintosh|Mac OS/i.test(ua) ? 'MacIntel'
    : /Android|Linux|X11/i.test(ua) ? 'Linux x86_64'
    : 'Win32';
  defineNav('platform', () => spoofPlatform);
  defineNav('hardwareConcurrency', () => 4);
  defineNav('deviceMemory', () => 8);

  /* ========== 7. WebGL GPU 信息伪装 ========== */
  const SPOOF_WEBGL_VENDOR = 'Google Inc. (Intel)';
  const SPOOF_WEBGL_RENDERER = 'ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)';
  function patchGetParameter(proto) {
    const orig = proto.getParameter;
    proto.getParameter = function (pname) {
      if (pname === 0x9245) return SPOOF_WEBGL_VENDOR;   // UNMASKED_VENDOR_WEBGL
      if (pname === 0x9246) return SPOOF_WEBGL_RENDERER; // UNMASKED_RENDERER_WEBGL
      return orig.apply(this, arguments);
    };
  }
  try { patchGetParameter(WebGLRenderingContext.prototype); } catch (e) {}
  try { if (window.WebGL2RenderingContext) patchGetParameter(WebGL2RenderingContext.prototype); } catch (e) {}

  /* ========== 8. 音频指纹噪声 ========== */
  try {
    if (window.OfflineAudioContext) {
      const origRender = OfflineAudioContext.prototype.startRendering;
      OfflineAudioContext.prototype.startRendering = function () {
        return origRender.apply(this, arguments).then((buffer) => {
          try {
            for (let c = 0; c < buffer.numberOfChannels; c++) {
              const data = buffer.getChannelData(c);
              for (let i = 0; i < data.length; i++) {
                data[i] += (Math.random() - 0.5) * 1e-7;
              }
            }
          } catch (e) {}
          return buffer;
        });
      };
    }
  } catch (e) {}

  /* ========== 9. Client Hints (UA-CH) 高熵信息伪装 ========== */
  try {
    if (navigator.userAgentData && typeof navigator.userAgentData.getHighEntropyValues === 'function') {
      const uaMajor = (/Chrome\/(\d+)/.exec(navigator.userAgent) || [, '120'])[1];
      const realPlatform = navigator.userAgentData.platform; // 保留平台品牌，仅抹平版本细节
      const platformVersion = realPlatform === 'macOS' ? '13.1.0' : realPlatform === 'Linux' ? '5.15.0' : '10.0.0';
      const fullVersion = uaMajor + '.0.0.0';
      navigator.userAgentData.getHighEntropyValues = function () {
        return Promise.resolve({
          platform: realPlatform,
          platformVersion: platformVersion,
          architecture: 'x86',
          bitness: '64',
          model: '',
          uaFullVersion: fullVersion,
          fullVersionList: [
            { brand: 'Chromium', version: fullVersion },
            { brand: 'Google Chrome', version: fullVersion },
            { brand: 'Not_A Brand', version: '8' }
          ],
          wow64: false
        });
      };
    }
  } catch (e) {}
})();
