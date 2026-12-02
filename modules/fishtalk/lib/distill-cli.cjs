// 蒸馏入口：模块在 dsh-web 进程里 spawn 这个脚本，让同步的 distill.run() 在子进程里跑完。
// 直接调 run() 会卡住 dsh-web 的事件循环（全量语料计算，几秒到几十秒）。
// 不能用 require('fishtalk/lib/distill')——fishtalk 的 package.json 有 exports 白名单，子路径被挡。
'use strict'

const { createRequire } = require('node:module')
const { existsSync } = require('node:fs')
const { join } = require('node:path')

// 优先用模块自带的库（vendor/fishtalk/lib），跟 lib.mjs 的 libDir() 保持一致
const CANDIDATES = [join(__dirname, 'vendor', 'fishtalk', 'lib')]
if (process.env.FISHTALK_LIB) CANDIDATES.push(process.env.FISHTALK_LIB)

const dir = CANDIDATES.find((d) => existsSync(join(d, 'store.js')))
if (!dir) {
  console.error(`找不到 fishtalk 的 lib 目录（试过 ${CANDIDATES.join('、')}）`)
  process.exit(1)
}

try {
  const req = createRequire(join(dir, 'store.js'))
  const { run } = req(join(dir, 'distill.js'))
  const r = run()
  const total = r && typeof r.total === 'number' ? ` total=${r.total}` : ''
  console.log(`distill ok${total}`)
} catch (e) {
  console.error(`distill failed: ${e && e.stack ? e.stack : e}`)
  process.exit(1)
}
