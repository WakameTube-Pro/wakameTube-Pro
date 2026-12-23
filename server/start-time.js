"use strict";
// 「?t=」で指定された開始位置を、秒(整数)にする。
// 読める形: 「90」「90s」「1m30s」「1h2m3s」。読めない・空・負・12時間より長いものは 0 (=最初から)
const MAX_SECONDS = 12 * 3600;

function startSeconds(value) {
    const s = String(value ?? "").trim().toLowerCase();
    if (!s) return 0;
    let sec = 0;
    if (/^\d{1,6}$/.test(s)) sec = Number(s);
    else {
        const m = /^(?:(\d{1,3})h)?(?:(\d{1,4})m)?(?:(\d{1,6})s)?$/.exec(s);
        if (!m) return 0;
        sec = Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
    }
    return sec > MAX_SECONDS ? 0 : sec;
}

module.exports = { startSeconds, MAX_SECONDS };
