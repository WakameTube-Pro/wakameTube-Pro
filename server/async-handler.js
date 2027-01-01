"use strict";
// Express 4 は async ハンドラが返す Promise の拒否をエラーハンドラへ渡さないため、
// リクエストがハングしたままになる。全ての async ルートをこれで包む。
function wrap(fn) {
  return (req, res, next) => {
    try {
      return Promise.resolve(fn(req, res, next)).catch(next);
    } catch (err) {
      // async 関数以外を包んだ場合や、引数の前処理で同期例外が出た場合も次へ渡す
      next(err);
    }
  };
}

module.exports = wrap;
