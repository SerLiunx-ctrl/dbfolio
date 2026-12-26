const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const base = process.env.DBFOLIO_FIXTURE_URL || "http://127.0.0.1:1425";

// 从真实入口启动，用当前页面的本地存储模拟桌面配置。禁止连接真实数据库。
async function fixture() {
  const savedName = "测试连接{0}$&";
  let callback = 0;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: () => ++callback, unregisterCallback: () => {},
    async invoke(command, args = {}) {
      if (command === "settings_get") return localStorage.getItem(args.key);
      if (command === "settings_set") {
        if (window.rejectSave && args.key === "ui_language") throw Error("Read only");
        localStorage.setItem(args.key, args.value);
        return;
      }
      if (command === "set_app_language") { window.nativeLanguage = args.language; return; }
      if (command === "session_list") return [{ id: "demo", name: savedName, engine:"mysql", host:"localhost", port:3306, readOnly:true }];
      if (command === "session_statuses" || command === "plugin:window|available_monitors" || command === "ai_providers") return [];
      if (command === "plugin:event|listen") return ++callback;
      if (command === "plugin:window|inner_size") return { width:1280, height:800 };
      if (command === "plugin:window|outer_position") return { x:0, y:0 };
      if (command === "system_accent_color") return "#0078d4";
      if (command === "updater_status") return { preferences: { automatic:false, channel:"preview" }, distribution:"portable" };
      if (command.startsWith("plugin:window|is_") || command === "ui_inactive") return false;
      if (command === "session_connect") throw Error("Unexpected connection attempt");
      return null;
    },
  };
}

(async () => {
  const browser = await chromium.launch({channel:process.env.DBFOLIO_TEST_BROWSER || "msedge",headless:true});
  try {
    const page = await browser.newPage({locale:"en-US",viewport:{width:1280,height:800}});
    const errors = [];
    page.on("pageerror",e=>errors.push(e.message));
    page.setDefaultTimeout(18000);
    page.setDefaultNavigationTimeout(60000);
    await page.addInitScript(fixture);
    await page.goto(base + "/");
    const button = name => page.getByRole("button", {name,exact:true});
    async function check(english) {
      const lang = english ? "en" : "zh-CN";
      const file = button(english ? "File" : "文件");
      await file.waitFor({timeout: 60000});
      assert.equal(await page.locator("html").getAttribute("lang"),lang);
      assert.equal(await page.evaluate(()=>window.nativeLanguage),lang);
      assert.equal(await page.evaluate(()=>window._VSCODE_NLS_LANGUAGE || "en"),english?"en":"zh-cn");
      await page.getByText("测试连接{0}$&", {exact:true}).first().waitFor();
      await file.click();
      await page.getByRole("menuitem",{name:english?/Preferences/:/首选项/}).click();
      const selector = page.locator('select:has(option[value="zh-CN"])');
      await selector.waitFor();
      return selector;
    }
    const first = await check(true);
    assert.equal(await first.inputValue(), "system");
    await page.evaluate(()=>window.rejectSave=true);
    await first.selectOption("zh-CN");
    await page.getByText("Could not save language preference",{exact:true}).first().waitFor();
    assert.equal(await first.inputValue(), "system");
    await page.evaluate(()=>window.rejectSave=false);
    await first.selectOption("zh-CN");
    await page.locator(".dw-language-notice").waitFor();
    assert.equal(await page.evaluate(()=>window.nativeLanguage),"en");
    await button("Layout and zoom").click();
    await button("Appearance").click();
    assert.equal(await first.inputValue(),"zh-CN");
    await page.reload();
    const second = await check(false);
    assert.equal(await second.inputValue(),"zh-CN");
    await second.selectOption("en");
    await page.locator(".dw-language-notice").waitFor();
    await page.reload();
    assert.equal(await (await check(true)).inputValue(),"en");
    assert.deepEqual(errors,[]);
    console.log("通过：真实客户端入口，英语和简中双向切换、记忆、保存失败、原生菜单语言、Monaco 资源和中文连接名原样显示。");
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
