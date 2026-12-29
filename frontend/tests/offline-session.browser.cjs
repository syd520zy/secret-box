const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
// Run after npm run build:offline with playwright-core and Edge installed.
// Only the web UI and storage are real here. Android prompts use a test bridge.
const path = require('node:path')
process.chdir(path.resolve(__dirname, '..'))
const html = require('../offline/android-page.cjs')(path.resolve('dist/offline'))
;(async () => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true })
  const page = await browser.newPage({
    viewport: { width: 360, height: 800 },
    hasTouch: true,
    isMobile: true,
  })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (e) => {
    console.log('pageerror', e.message.slice(0, 140))
    errors.push(e.message)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') console.log(m.text().slice(0, 160))
  })
  page.on('dialog', (d) => d.accept())
  const back = async (handled = true) => {
    assert.equal(await page.evaluate(() => window.navigateBack()), handled)
  }
  const checkActions = async (selector, expected = 2) => {
    const buttons = l(selector + ' > button')
    await buttons.first().waitFor()
    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ width, height: 760 })
      const boxes = await buttons.evaluateAll((nodes) =>
        nodes.map((node) => {
          const { left, right, top, height } = node.getBoundingClientRect()
          return {
            left,
            right,
            top,
            height,
            label: node.innerText,
            overflow: node.scrollWidth > node.clientWidth + 1,
          }
        }),
      )
      assert.equal(boxes.length, expected, selector)
      for (const [i, b] of boxes.entries()) {
        assert(
          b.left >= 0 &&
            b.right <= width &&
            !b.overflow &&
            b.height >= 44 &&
            b.height < 56 &&
            b.top === boxes[0].top &&
            (!i || boxes[i - 1].right < b.left),
          JSON.stringify({ selector, width, boxes }),
        )
      }
    }
    await page.setViewportSize({ width: 360, height: 800 })
  }
  const btn = (n) => page.getByRole('button', { name: n, exact: true })
  const l = (s) => page.locator(s)
  try {
    await page.route('**/*', (route) =>
      route.request().url() === 'https://vault.invalid/'
        ? route.fulfill({ contentType: 'text/html', body: html })
        : route.abort(),
    )
    await page.addInitScript(() => {
      window.Offline = {
        copyField: () => true,
        elapsedTime: () => performance.now(),
        hasHelper: () => !!window.hasPlugin,
        bioEnabled: () => !window.noBio,
        biometric: (v, n, title) => {
          ;(window.prompts ??= []).push({ n, title })
        },
        notifications: () => !!window.permitted,
        notificationsEnabled: () => window.localNotify !== false,
        setNotifications: (enabled) => {
          window.localNotify = enabled
          window.refreshPermission()
        },
        schedule: (dates) => {
          window.schedule = dates
        },
        pageReady: () => {},
        discardText: () => {},
        hasText: () => false,
        pickerTimeout: () => {},
        recoverySize: () => 0,
      }
    })
    await page.clock.install()
    await page.goto('https://vault.invalid/')
    await l('.welcome').waitFor()
    assert.equal(await btn('从云端恢复').count(), 0)
    await page.evaluate(() => {
      window.hasPlugin = true
      window.refreshPermission()
    })
    assert.equal(await btn('从云端恢复').count(), 1)
    await page.evaluate(() => {
      window.hasPlugin = false
      window.refreshPermission()
    })
    const payment = process.argv.includes('--payment')
    const pwd = 'TestOnly!2026'

    const load = require(process.cwd() + '/offline/drill.cjs'),
      m = load('offline/model'),
      s = load('offline/storage'),
      db = m.empty()
    db.tabs = ['一组', '二组', '三组', '四组', '五组']
    for (let i = 1; i <= 150; i++)
      db.items.push({
        ...m.item('account'),
        title: '示例' + i,
        data: {
          platform: 'demo',
          registered: '2026-01-01',
          password: 'DemoPw' + i,
          usage: payment ? '银行支付密码' : '通用',
        },
        quickFill: payment ? undefined : ['password'],
        group: db.tabs[i % 5],
      })
    for (let i = 0; i < db.items.length - 1; ++i) db.items[i].links = [db.items[i + 1].key]
    const bytes = await s.exportPackage(db, 'synthetic-only-demo')
    await btn('从备份恢复或打开只读资料包').click()
    await l('.welcome input[type=file]').setInputFiles({
      name: 'demo.axb',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(bytes),
    })
    await l('.welcome input[type=password]').first().fill('synthetic-only-demo')
    await btn('打开').click()
    await btn('确认恢复到本机').waitFor()
    await checkActions('.welcome .split-actions')
    assert((await l('.welcome .notice').innerText()).includes('150 条资料'))
    for (let i of [1, 2]) await l('.welcome input[type=password]').nth(i).fill(pwd)
    await btn('确认恢复到本机').click()
    const tile = l('.tile').filter({ hasText: '账号密码' })
    assert((await tile.innerText()).includes('150'))

    const snapshot = await page.evaluate(
      () =>
        new Promise((res, rej) => {
          const req = indexedDB.open('anxin.local', 1)
          req.onsuccess = () => {
            const g = req.result.transaction('vault').objectStore('vault').get('snapshot')
            g.onsuccess = () => res(g.result)
            g.onerror = () => rej('fixture unavailable')
          }
        }),
    )
    const sessionKey = Buffer.from(await s.authenticate(snapshot, pwd)).toString('base64url')
    const calls = () => page.evaluate(() => window.prompts || [])
    const accept = async () => {
      const prompt = (await calls()).at(-1)
      await page.evaluate(([k, n]) => window.bioOpen(k, n), [sessionKey, prompt.n])
    }
    const fallback = async () => {
      const prompt = (await calls()).at(-1)
      await page.evaluate((n) => window.bioFallback(n), prompt.n)
    }
    const waitCalls = async (n) => {
      await page.waitForFunction((m) => window.prompts?.length === m, n, { timeout: 4000 })
    }
    await page.reload()
    await waitCalls(1)
    assert.equal(await l('.welcome').count(), 0)
    await accept()
    await tile.click()
    await btn('二组').click()
    await btn('三组').click()
    await l('.search input').fill('示例')
    assert.equal(await l('.entry.record').count(), 60)
    await page.evaluate(() => window.scrollTo(0, 380))
    await l('.entry.record').nth(5).click()
    await waitCalls(2)
    assert.equal(await l('.mask input').count(), 0)
    assert(!(await l('.detail').innerText()).includes('DemoPw'))
    await accept()
    await btn('立即隐藏').waitFor()
    assert((await l('.detail').innerText()).includes('DemoPw'))
    await l('.detail > button.link').first().click()
    assert.equal(await l('.group-strip [aria-pressed=true]').count(), 2)
    assert.equal(await l('.search input').inputValue(), '示例')
    assert.equal(await l('.entry.record').count(), 60)
    assert.equal(await page.evaluate(() => scrollY), 380)
    await l('.entry.record').nth(6).click()
    assert((await l('.detail').innerText()).includes('DemoPw'))
    assert.equal((await calls()).length, 2)
    await l('.detail .entry').filter({ hasText: '设置提醒' }).click()
    await checkActions('.date-actions', 3)
    assert.deepEqual(await l('.date-actions button').allTextContents(), ['取消', '关闭提醒', '保存设置'])
    await checkActions('.date-prompt .login-actions', 4)
    await btn('取消').click()
    const previousTitle = await l('.section-title').innerText()
    await l('.detail .entry').filter({ hasText: '示例' }).first().click()
    await btn('‹ 返回上一条资料').waitFor()
    await back()
    assert.equal(await l('.section-title').innerText(), previousTitle)
    await back()
    assert.equal(await l('.group-strip [aria-pressed=true]').count(), 2)
    await l('.entry.record').nth(7).click()
    await page.clock.fastForward(300010)
    await page.evaluate(() => window.resumeVault(true))
    assert(!(await l('.detail').innerText()).includes('DemoPw'))
    if (payment) assert.equal(await btn('随机生成强密码').count(), 0)
    await btn(payment ? '复制支付密码' : '复制密码').click()
    await waitCalls(3)
    await fallback()
    // A late success from the dismissed native prompt must be ignored.
    await accept()
    await l('.mask input[type=password]').waitFor()
    await checkActions('.mask .split-actions')
    assert(!(await l('.detail').innerText()).includes('DemoPw'))
    await l('.mask input[type=password]').fill(pwd)
    await btn('验证并继续').click()
    await l('.mask').waitFor({ state: 'hidden' })
    assert((await l('.detail').innerText()).includes('DemoPw'))
    await btn('锁定').click()
    await l('.welcome').waitFor()
    assert.equal((await calls()).length, 3)
    await page.evaluate(() => window.resumeVault(true))
    await waitCalls(4)
    await fallback()
    await checkActions('.welcome .split-actions')
    await l('.welcome input[type=password]').fill(pwd)
    await btn('解锁').click()
    await l('.detail').waitFor()
    assert(!(await l('.detail').innerText()).includes('DemoPw'))
    await l('.detail > button.link').first().click()
    assert.equal(await l('.group-strip [aria-pressed=true]').count(), 2)
    assert.equal(await l('.search input').inputValue(), '示例')
    console.log(
      'PASS common passwords, biometric entry and step up, expiry, stale rejection and password fallback, manual lock and back',
    )
    await btn('新增分组').click()
    await checkActions('.sheet .split-actions')
    await back()
    assert.equal(await l('.mask').count(), 0)
    await btn('批量移动').click()
    await checkActions('.batch-bar', 3)
    await back()
    await btn('新增资料').click()
    await l('.editor').waitFor()
    await checkActions('.editor .edit-actions')
    await btn('随机生成强密码').click()
    await checkActions('.sheet .login-actions', 3)
    await checkActions('.sheet .split-actions')
    await back()
    await back()
    await btn('新增资料').click()
    await l('.editor input[required]').first().fill('草稿')
    page.removeAllListeners('dialog')
    page.once('dialog', (d) => d.dismiss())
    await back()
    assert.equal(await l('.editor').count(), 1)
    page.on('dialog', (d) => d.accept())
    await back()
    assert.equal(await l('.group-strip [aria-pressed=true]').count(), 2)
    await back()
    await tile.waitFor()
    await back(false)
    await btn('我的').click()
    await page.getByRole('button', { name: /导出个人完整备份/ }).click()
    await checkActions('.backup .split-actions')
    await btn('取消').click()
    await l('.profile').waitFor()
    const toggle = page.getByRole('switch', { name: '本地通知' })
    const toggleState = async (value) =>
      assert.equal(await toggle.getAttribute('aria-checked'), String(value))
    await toggleState(false)
    await toggle.click()
    await toggleState(false)
    await page.evaluate(() => {
      window.permitted = true
      window.refreshPermission()
    })
    await toggleState(true)
    await toggle.click()
    await toggleState(false)
    await page.evaluate(() => window.refreshPermission())
    await toggleState(false)
    await toggle.click()
    await toggleState(true)
    await page.evaluate(() => {
      window.permitted = false
      window.refreshPermission()
    })
    await toggleState(false)
    await page.evaluate(() => {
      window.noBio = true
      window.bioChanged()
    })
    await page.getByRole('switch', { name: '生物识别' }).click()
    await checkActions('.mask .split-actions')
    await btn('取消').click()
    for (const setting of ['首页分类', '资料模板', '识别别名']) {
      await page.getByRole('button', { name: setting }).click()
      await checkActions('.preferences .split-actions')
      await btn('取消').click()
    }
    await page.getByRole('button', { name: /安全与提醒/ }).click()
    await checkActions('.preferences .split-actions')
    await back()
    await l('.profile').waitFor()
    await back()
    await tile.waitFor()
    await btn('提醒').click()
    await btn('新增').click()
    await checkActions('.agenda .split-actions')
    await back()
    assert.equal(await l('.agenda form').count(), 0)
    await back()
    await l('button.quick').click()
    await l('.sources button').filter({ hasText: '粘贴多行文字' }).click()
    await l('textarea').fill('APP 账号：\n示例邮箱：test@example.invalid/TestOnly!Demo')
    await btn('识别并核对').click()
    await checkActions('.bulk-bar .split-actions')
    await checkActions('.import-row .row-actions', 3)
    assert.deepEqual((await l('.import-row .row-actions button').allTextContents()).slice(-2), [
      '跳过',
      '确认此条',
    ])
    await btn('修改原文').click()
    await back()
    await l('.sources').waitFor()
    await back()
    await tile.waitFor()
    await back(false)
    console.log(
      'PASS back navigation, linked details, draft protection, groups, settings, reminders and import',
    )
    console.log('PASS local notification switch and aligned actions at 320, 360, 390 and 430px')
    assert.equal(errors.length, 0)
  } finally {
    await browser.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
