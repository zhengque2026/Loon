(function () {
/*
 * 京东去广告 v2 —— 适配京东 App 15.9.50+ 新协议
 * ==================================================
 * 兼容：
 *   1. 老协议：URL 带 functionId=xxx，响应为明文 JSON
 *   2. 新协议：functionId 藏于 base64 POST body，响应体整体 base64 编码
 *
 * 处理逻辑：解码响应 → 按内容特征识别接口 → 清洗广告 → 按原格式(明文/base64)回写
 * 无广告可清时原样放行（不改写，避免误伤 basicConfig 等大响应）
 */

const url = $request.url;
const body = $response.body;
if (!body || typeof body !== 'string') return $done({});

// 仅处理京东主 API（防误用）
if (!/^https?:\/\/api\.m\.jd\.com\/client\.action/.test(url)) return $done({});

// ---------- 快速预筛（2026-12-23 备好，待实测当前版后再启用）----------
// client.action 是京东统一网关，脚本对每个京东 API 请求都触发。
// 响应里没有任何清洗标记时直接放行，省掉整包 JSON.parse / base64 解码。
// 明文查标记原文；base64 查标记在 3 种字节对齐下的确定子串（已随机验证）。
const MARKERS = ['floors','floorList','webViewFloorList','"images"','showTimesDaily','bannerInfo','guideInfo','newUserGuide','guideLayer','floatGuide','bottomGuide','slideGuide','tabGuide','popMessage','popASwitch','areaPopSwitch','homeConfig','iconInfo','roofTop'];
const MARKERS_B64 = ['Zmxvb3Jz','Zsb29yc','mbG9vcn','Zmxvb3JMaXN0','Zsb29yTGlzd','mbG9vckxpc3','d2ViVmlld0Zsb29yTGlzd','dlYlZpZXdGbG9vckxpc3','3ZWJWaWV3Rmxvb3JMaXN0','ImltYWdlcy','JpbWFnZXMi','iaW1hZ2VzI','c2hvd1RpbWVzRGFpbH','Nob3dUaW1lc0RhaWx5','zaG93VGltZXNEYWlse','YmFubmVySW5mb','Jhbm5lckluZm','iYW5uZXJJbmZv','Z3VpZGVJbmZv','d1aWRlSW5mb','ndWlkZUluZm','bmV3VXNlckd1aWRl','5ld1VzZXJHdWlkZ','uZXdVc2VyR3VpZG','Z3VpZGVMYXllc','d1aWRlTGF5ZX','ndWlkZUxheWVy','ZmxvYXRHdWlkZ','Zsb2F0R3VpZG','mbG9hdEd1aWRl','Ym90dG9tR3VpZG','JvdHRvbUd1aWRl','ib3R0b21HdWlkZ','c2xpZGVHdWlkZ','NsaWRlR3VpZG','zbGlkZUd1aWRl','dGFiR3VpZG','RhYkd1aWRl','0YWJHdWlkZ','cG9wTWVzc2FnZ','BvcE1lc3NhZ2','wb3BNZXNzYWdl','cG9wQVN3aXRja','BvcEFTd2l0Y2','wb3BBU3dpdGNo','YXJlYVBvcFN3aXRja','FyZWFQb3BTd2l0Y2','hcmVhUG9wU3dpdGNo','aG9tZUNvbmZpZ','hvbWVDb25maW','ob21lQ29uZmln','aWNvbkluZm','ljb25JbmZv','pY29uSW5mb','cm9vZlRvc','Jvb2ZUb3','yb29mVG9w'];
const _head = body.slice(0, 64).trimStart();
const _list = (_head[0] === '{' || _head[0] === '[') ? MARKERS : MARKERS_B64;
let _hit = false;
for (const _m of _list) { if (body.indexOf(_m) !== -1) { _hit = true; break; } }
if (!_hit) return $done({});

// ---------- 纯 JS base64 / UTF-8 工具（不依赖 atob/btoa/TextDecoder） ----------
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function b64DecodeBytes(str) {
  str = str.replace(/\s+/g, '').replace(/=+$/, '');
  const out = [];
  let buf = 0, bits = 0;
  for (let i = 0; i < str.length; i++) {
    const c = B64.indexOf(str[i]);
    if (c === -1) continue;
    buf = (buf << 6) | c;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buf >> bits) & 0xff);
    }
  }
  return out;
}

function bytesToUtf8(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    s += String.fromCharCode.apply(null, bytes.slice(i, i + 8192));
  }
  try { return decodeURIComponent(escape(s)); } catch (e) { return s; }
}

function utf8ToBytes(s) {
  return unescape(encodeURIComponent(s));
}

function b64EncodeStr(str) {
  const bytes = utf8ToBytes(str);
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const c1 = bytes.charCodeAt(i++) & 0xff;
    const c2 = i < bytes.length ? bytes.charCodeAt(i++) & 0xff : NaN;
    const c3 = i < bytes.length ? bytes.charCodeAt(i++) & 0xff : NaN;
    out += B64[c1 >> 2];
    out += B64[((c1 & 3) << 4) | ((isNaN(c2) ? 0 : c2) >> 4)];
    out += isNaN(c2) ? '=' : B64[((c2 & 15) << 2) | ((isNaN(c3) ? 0 : c3) >> 6)];
    out += isNaN(c3) ? '=' : B64[c3 & 63];
  }
  return out;
}

// ---------- 广告清洗规则 ----------
// 楼层黑名单（合并自原插件各接口规则，按 mId 匹配）
const FLOOR_BLACKLIST = [
  // 物流页
  'banner', 'jdDeliveryBanner',
  // 订单页
  'bannerFloor', 'bpDynamicFloor', 'plusFloor',
  // 我的页
  'bigSaleFloor', 'buyOften', 'newAttentionCard', 'newBigSaleFloor',
  'newStyleAttentionCard', 'newsFloor', 'noticeFloor', 'recommendfloor'
];

// 首页 welcomeHome 广告楼层（按 type 匹配）
const HOMEFLOOR_DEL = [
  'bottomXview', // 底部悬浮通栏推广
  'float',       // 悬浮推广小圆图
  'photoCeiling',// 顶部通栏动图推广
  'ruleFloat',   // 资质与规则
  'searchIcon',  // 右上角消费券
  'topRotate',   // 左上角 logo
  'tabBarAtmosphere', // 底部悬浮通栏推广
  'banner', 'topBanner', 'brandBanner', 'superBrandDay', // 首页顶部品牌横幅
  'guide', 'newUserGuide', 'guideLayer', 'floatGuide', 'bottomGuide' // 向上滑动等引导浮层
];

// 我的页 iconToolFloor 保留入口（排序用）
const ICON_SORT = [
  'applezhushou', 'lingjindouxin', 'dongdongnongchangxin', 'chongwangwang',
  'kehufuwu', 'xianzhiguanjia', 'wenyisheng', 'jijianfuwu',
  'zhuanzuanhongbao', 'huanletaojin'
];

function cleanFloors(p) {
  let changed = false;
  if (!Array.isArray(p.floors) || p.floors.length === 0) return false;
  const before = p.floors.length;
  p.floors = p.floors.filter(f => {
    if (!f || typeof f !== 'object') return true;
    if (FLOOR_BLACKLIST.indexOf(f.mId) !== -1) return false;
    return true;
  });
  if (p.floors.length !== before) changed = true;

  for (const f of p.floors) {
    if (!f || typeof f !== 'object') continue;
    const d = f.data;
    if (f.mId === 'basefloorinfo' && d && typeof d === 'object') {
      // 我的页：弹窗 / 底部会员续费横幅 / 右下角动图
      if (d.commonPopup !== undefined) { delete d.commonPopup; changed = true; }
      if (d.commonPopup_dynamic !== undefined) { delete d.commonPopup_dynamic; changed = true; }
      if (Array.isArray(d.commonTips) && d.commonTips.length) { d.commonTips = []; changed = true; }
      if (Array.isArray(d.commonWindows) && d.commonWindows.length) { d.commonWindows = []; changed = true; }
      if (d.floatLayer !== undefined) { delete d.floatLayer; changed = true; }
    } else if (f.mId === 'iconToolFloor' && d && typeof d === 'object' && Array.isArray(d.nodes)) {
      // 我的页：底部工具栏只留常用入口
      for (let gi = 0; gi < d.nodes.length; gi++) {
        if (Array.isArray(d.nodes[gi]) && d.nodes[gi].length) {
          const beforeLen = d.nodes[gi].length;
          d.nodes[gi] = d.nodes[gi]
            .filter(i => i && ICON_SORT.indexOf(i.functionId) !== -1)
            .sort((a, b) => ICON_SORT.indexOf(a.functionId) - ICON_SORT.indexOf(b.functionId));
          if (d.nodes[gi].length !== beforeLen) changed = true;
        }
      }
    } else if (f.mId === 'orderIdFloor' && d && typeof d === 'object') {
      // 我的页：发布评价提醒
      if (d.commentRemindInfo && Array.isArray(d.commentRemindInfo.infos) && d.commentRemindInfo.infos.length) {
        d.commentRemindInfo.infos = [];
        changed = true;
      }
    } else if (f.mId === 'userinfo' && d && typeof d === 'object') {
      // 我的页：开通 plus 会员卡片
      if (d.newPlusBlackCard !== undefined) { delete d.newPlusBlackCard; changed = true; }
    }
  }
  return changed;
}

function cleanPayload(p) {
  let changed = false;

  // 开屏广告（start / startup 完整配置）
  if (Array.isArray(p.images)) {
    if (p.images.length) { p.images = []; changed = true; }
    if (p.showTimesDaily !== undefined && p.showTimesDaily !== 0 && p.showTimesDaily !== '0') { p.showTimesDaily = 0; changed = true; }
  }

  // 首页配置 welcomeHome
  if (Array.isArray(p.floorList) && p.floorList.length) {
    const before = p.floorList.length;
    p.floorList = p.floorList.filter(i => !(i && HOMEFLOOR_DEL.indexOf(i.type) !== -1));
    if (p.floorList.length !== before) changed = true;
  }
  if (Array.isArray(p.webViewFloorList) && p.webViewFloorList.length) {
    p.webViewFloorList = [];
    changed = true;
  }

  // 物流页 deliverLayer / orderTrackBusiness
  if (p.bannerInfo !== undefined) { delete p.bannerInfo; changed = true; }

  // 引导浮层 / 首页弹窗开关（向上滑动引导、popMessage 等）
  for (const k of ['guideInfo','newUserGuide','guideLayer','floatGuide','bottomGuide','slideGuide','tabGuide','popMessage','popASwitch','areaPopSwitch']) {
    if (p[k] !== undefined) { if (k.indexOf('pop')===0||k.indexOf('area')===0) p[k]=0; else delete p[k]; changed = true; }
  }

  // 首页 homeConfig 弹窗/引导开关（向上滑动引导图等）
  if (p.homeConfig && typeof p.homeConfig === 'object') {
    for (const k of ['popASwitch','areaPopSwitch']) {
      if (p.homeConfig[k] !== undefined && p.homeConfig[k] !== 0 && p.homeConfig[k] !== '0') { p.homeConfig[k] = 0; changed = true; }
    }
    for (const k of ['guideMarketingImg','guideDefaultImg']) {
      if (p.homeConfig[k]) { p.homeConfig[k] = ''; changed = true; }
    }
  }

  // 新品页 getTabHomeInfo
  if (p.result && typeof p.result === 'object') {
    if (p.result.iconInfo !== undefined) { delete p.result.iconInfo; changed = true; }
    if (p.result.roofTop !== undefined) { delete p.result.roofTop; changed = true; }
  }

  // 订单页 / 我的页 / 物流页 楼层清洗
  if (cleanFloors(p)) changed = true;

  return changed;
}

// ---------- 主流程 ----------
// 大响应直接放行（如 basicConfig 800KB，无广告清洗点）
if (body.length > 2000000) return $done({});

let obj = null;
let isB64 = false;

// 1) 明文 JSON（老协议 / 非 base64 响应）
try {
  obj = JSON.parse(body);
} catch (e) {
  // 2) base64 JSON（京东 15.9.50+ 新协议）
  if (/^[A-Za-z0-9+/=]+$/.test(body) && body.length % 4 === 0) {
    try {
      obj = JSON.parse(bytesToUtf8(b64DecodeBytes(body)));
      isB64 = true;
    } catch (e2) { obj = null; }
  }
}

if (!obj || typeof obj !== 'object') return $done({});

// 解包装：{"code":..,"data":{..}} → 清洗 data 层；其它结构 → 直接清洗
let target = obj;
if (!Array.isArray(obj) && obj.data && typeof obj.data === 'object') {
  target = obj.data;
}

let changed = cleanPayload(target);
if (target !== obj && cleanPayload(obj)) changed = true;
if (!changed) return $done({});
return $done({ body: isB64 ? b64EncodeStr(JSON.stringify(obj)) : JSON.stringify(obj) });
})();
