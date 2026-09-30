(function () {
  'use strict';

  const origRTCPeerConnection = window.RTCPeerConnection || window.webkitRTCPeerConnection;
  if (!origRTCPeerConnection) return;

  // 正则：精准匹配常见内网 IP 格式 (192.168.x.x, 10.x.x.x, 172.16-31.x.x, 127.x.x.x)
  const lanIpRegex = /(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|127\.\d{1,3}\.\d{1,3}\.\d{1,3})/g;
  const dummyMDNS = '00000000-0000-0000-0000-000000000000.local';

  // 清理 Candidate 字符串中的内网/真实 IP
  function cleanCandidateStr(candidateStr) {
    if (!candidateStr) return candidateStr;
    // 如果是 本地局域网 (typ host) 候选者，将 IP 强行替换为匿名 mDNS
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

  // --- 附加指纹混淆 (Canvas / Audio / 硬件) ---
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

  try {
    Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 4, configurable: true });
    Object.defineProperty(navigator, 'deviceMemory', { get: () => 8, configurable: true });
  } catch (e) {}
})();