chrome.runtime.onInstalled.addListener(() => {
  if (chrome.privacy && chrome.privacy.network && chrome.privacy.network.webRTCIPHandlingPolicy) {
    chrome.privacy.network.webRTCIPHandlingPolicy.set({
      // 禁用非代理接口上的 UDP，防止打洞绕过代理泄露公网/内网 IP
      value: 'disable_non_proxied_udp'
    });
  }
});