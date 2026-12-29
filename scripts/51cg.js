// 51吃瓜去广告:CSS隐藏广告容器 + 清空视频贴片/首页弹窗数据
// QX 同一 URL 只应用一条 response-body,三件事必须在一条脚本里做完
(function () {
  try {
    var body = $response.body;
    if (!body || typeof body !== "string") { $done({}); return; }

    // 视频播放器贴片广告:清空数组并把时长归零,播放器直接进正片
    body = body.replace(/"video_player_ads"\s*:\s*\[[^\]]*\]/g, '"video_player_ads":[]');
    body = body.replace(/"ads_duration"\s*:\s*\d+/g, '"ads_duration":0');

    // 首页弹窗广告数据清空,弹窗无素材可弹
    body = body.replace(/(id="home-pop-ads-data">)\[[\s\S]*?\](<\/script>)/g, "$1[]$2");

    // 第三方广告/统计 SDK 脚本标签直接删掉,不再发起请求(域名另有 host reject 兜底)
    body = body.replace(/<script[^>]*src="https?:\/\/[^"]*(?:smartrecoedge\.com|smartxreco\.com|addtoany\.com|googletagmanager\.com)[^"]*"[^>]*>\s*<\/script>/g, "");

    // 页面广告容器隐藏:列表广告卡/轮播/浮窗/顶部底部 banner/按钮广告/热门应用标题
    var css = ".ad-item,.post-card-ads,[id^='ad-card-'],#adFloat,[id^='float-'],.xqbj-component-adfloat,.xqbj-component-ssp-float-icon,.horizontal-block,.banner-swiper,.txt-apps,.article-bottom-apps,.ads-title,[id^='article-top-banner-'],[id^='article-bottom-ads-'],.addbox,.download-box,.app-download,.ai-link-ad,[data-sdk-ad-bubble],a[data-event='ad_click'],[class*='pop-ads'],[id*='pop-ads']{display:none!important;visibility:hidden!important;opacity:0!important;pointer-events:none!important}";
    if (body.indexOf("</head>") !== -1) {
      body = body.replace("</head>", "<style>" + css + "</style></head>");
    }
    $done({ body: body });
  } catch (e) {
    $done({});
  }
})();
