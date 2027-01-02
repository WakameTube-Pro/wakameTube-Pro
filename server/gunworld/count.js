// 対戦サーバーとの窓口。組み込んでいないとき(Vercel・Netlify)は、誰もいない扱い
let api = { count: () => 0, list: () => [], kick: () => false };
module.exports = { set: (a) => { api = a; }, get: () => api.count(), list: () => api.list(), kick: (id) => api.kick(id) };
