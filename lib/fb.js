'use strict';
const GRAPH = 'https://graph.facebook.com';

function cfg() {
  const version = process.env.FB_GRAPH_VERSION || 'v21.0';
  const pageId = process.env.FB_PAGE_ID;
  const token = process.env.FB_PAGE_TOKEN;
  if (!pageId || !token) throw new Error('Thiếu FB_PAGE_ID hoặc FB_PAGE_TOKEN trong .env');
  return { version, pageId, token };
}

// Lỗi tạm thời: 1/2 lỗi nội bộ, 4/17/32/613 quá giới hạn tần suất
const TRANSIENT = [1, 2, 4, 17, 32, 613];

async function graph(url, options = {}, attempt = 0) {
  let res;
  try {
    res = await fetch(url, options);
  } catch (netErr) {
    if (attempt < 3) {
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      return graph(url, options, attempt + 1);
    }
    throw new Error(`Không kết nối được Facebook: ${netErr.message}`);
  }
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Graph API trả về dữ liệu lạ: ${text.slice(0, 200)}`);
  }
  if (!res.ok || json.error) {
    const e = json.error || {};
    if (TRANSIENT.includes(e.code) && attempt < 3) {
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      return graph(url, options, attempt + 1);
    }
    const err = new Error(e.message || `HTTP ${res.status}`);
    err.fbCode = e.code;
    err.fbSubcode = e.error_subcode;
    throw err;
  }
  return json;
}

async function getPage() {
  const { version, pageId, token } = cfg();
  return graph(`${GRAPH}/${version}/${pageId}?fields=id,name&access_token=${encodeURIComponent(token)}`);
}

const MSG_FIELDS =
  'id,created_time,from,message,sticker,' +
  'attachments{mime_type,name,image_data{url,preview_url},video_data{url,preview_url},file_url}';

/**
 * Lấy các hội thoại có thay đổi từ sinceTs (ms) đến nay, kèm toàn bộ tin nhắn từ sinceTs.
 * Facebook trả hội thoại mới cập nhật trước, nên gặp hội thoại cũ hơn sinceTs thì dừng.
 */
async function fetchUpdated(sinceTs, { maxConvPages = 40 } = {}) {
  const { version, pageId, token } = cfg();
  const fields = `id,updated_time,participants,messages.limit(25){${MSG_FIELDS}}`;
  let url =
    `${GRAPH}/${version}/${pageId}/conversations?platform=messenger` +
    `&fields=${encodeURIComponent(fields)}&limit=25&access_token=${encodeURIComponent(token)}`;

  const out = [];
  for (let i = 0; i < maxConvPages && url; i++) {
    const json = await graph(url);
    let stop = false;
    for (const c of json.data || []) {
      if (Date.parse(c.updated_time) < sinceTs) {
        stop = true;
        break;
      }
      out.push(c);
    }
    if (stop) break;
    url = json.paging?.next || null;
  }

  // Hội thoại nhiều tin hơn 25 trong khoảng cần lấy: đọc tiếp trang sau
  for (const c of out) {
    let msgs = c.messages?.data || [];
    let next = c.messages?.paging?.next || null;
    for (let i = 0; i < 10 && next; i++) {
      const oldest = msgs[msgs.length - 1];
      if (!oldest || Date.parse(oldest.created_time) < sinceTs) break;
      const j = await graph(next);
      msgs = msgs.concat(j.data || []);
      next = j.paging?.next || null;
    }
    c.allMessages = msgs;
  }
  return { pageId, conversations: out };
}

/** Gửi tin văn bản. tag = 'HUMAN_AGENT' khi đã quá 24h kể từ tin cuối của khách. */
async function sendText({ psid, text, tag }) {
  const { version, pageId, token } = cfg();
  const body = {
    recipient: { id: psid },
    message: { text },
    messaging_type: tag ? 'MESSAGE_TAG' : 'RESPONSE',
  };
  if (tag) body.tag = tag;
  return graph(`${GRAPH}/${version}/${pageId}/messages?access_token=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

module.exports = { cfg, graph, getPage, fetchUpdated, sendText };
