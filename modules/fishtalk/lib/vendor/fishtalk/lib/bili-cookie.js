'use strict';

/**
 * B 站 cookie 来源：环境变量 FISHTALK_BILI_COOKIE，或 $FISHTALK_HOME/bili.cookie。
 * 机房 IP 直连 api.bilibili.com 的 view/评论接口会 412，带上 SESSDATA + buvid3 才放行。
 * 懒加载一次，读不到就返回空串（请求照旧不带 cookie）。
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

let cached = null;

function cookie() {
  if (cached !== null) return cached;
  const env = String(process.env.FISHTALK_BILI_COOKIE || '').trim();
  if (env) {
    cached = env;
    return cached;
  }
  const home = process.env.FISHTALK_HOME || path.join(os.homedir(), '.fishtalk');
  try {
    cached = fs.readFileSync(path.join(home, 'bili.cookie'), 'utf8').trim();
  } catch (error) {
    cached = '';
  }
  return cached;
}

module.exports = { cookie };
