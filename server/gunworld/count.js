// いま対戦中の人数。対戦サーバーを組み込んでいないとき(Vercel・Netlify)は 0
let read = () => 0;
module.exports = { set: (f) => { read = f; }, get: () => read() };
