// WebRTC 泄露防护（原有功能）
chrome.runtime.onInstalled.addListener(() => {
  if (chrome.privacy && chrome.privacy.network && chrome.privacy.network.webRTCIPHandlingPolicy) {
    chrome.privacy.network.webRTCIPHandlingPolicy.set({
      // 禁用非代理接口上的 UDP，防止打洞绕过代理泄露公网/内网 IP
      value: 'disable_non_proxied_udp'
    });
  }
});

// Accept-Language 请求头伪装，与 inject.js 中 navigator.language 的伪装值保持一致
const SPOOF_ACCEPT_LANGUAGE = 'en-US,en;q=0.9';

function applyAcceptLanguageRule() {
  if (!chrome.declarativeNetRequest || !chrome.declarativeNetRequest.updateDynamicRules) return;
  chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [1],
    addRules: [
      {
        id: 1,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [
            { header: 'Accept-Language', operation: 'set', value: SPOOF_ACCEPT_LANGUAGE }
          ]
        },
        condition: {
          resourceTypes: [
            'main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font',
            'object', 'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'other'
          ]
        }
      }
    ]
  });
}

chrome.runtime.onInstalled.addListener(applyAcceptLanguageRule);
chrome.runtime.onStartup.addListener(applyAcceptLanguageRule);
