const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function run() {
  const browser = await chromium.launch({ channel: process.env.DBFOLIO_TEST_BROWSER || "msedge", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 700 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const url = process.env.DBFOLIO_UI_URL || "http://127.0.0.1:1425";
    await page.goto(url + "/tests/fixtures/connection-home.html?overview&zoom=2", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.homeFixture?.appearanceLoaded());

    const selectSession = id => page.evaluate(id => window.homeFixture.selectOverviewSession(id), id);
    const infoMode = mode => page.evaluate(mode => window.homeFixture.overviewInfoMode(mode), mode);
    const statusCalls = () => page.evaluate(() => window.homeFixture.calls
      .filter(call => call.command === "meta_server_info").map(call => call.args.sessionId));
    const tab = name => page.getByRole("tab", { name: "会话信息 · " + name, exact: true });
    const overview = page.locator("#dw-session-overview");

    await selectSession("online");
    await page.evaluate(() => window.homeFixture.openOverviewQuery());
    const query = page.getByRole("tab", { name: /^查询/ });
    await query.waitFor();
    assert.equal(await query.getAttribute("aria-selected"), "true");
    assert.deepEqual(await statusCalls(), []);

    const appearance = locator => locator.evaluate(async element => {
      await Promise.allSettled(element.getAnimations().map(animation => animation.finished));
      const style = getComputedStyle(element);
      return {
        top: element.offsetTop,
        height: element.offsetHeight,
        width: element.getBoundingClientRect().width,
        style: {
          backgroundColor: style.backgroundColor,
          color: style.color,
          fontSize: style.fontSize,
          fontWeight: style.fontWeight,
          padding: style.padding,
          borderRadius: style.borderRadius,
        },
      };
    });

    const postgresTab = tab("报表实验库");
    const strip = page.getByRole("tablist", { name: "工作区页签" });
    assert.equal(await strip.getByRole("tab").first().getAttribute("id"), "dw-session-overview-tab");
    assert.match(await postgresTab.getAttribute("class"), /(?:^|\s)dw-workspace-tab(?:\s|$)/);
    assert.equal(await postgresTab.getAttribute("data-sort-tab"), null);
    assert.equal(await postgresTab.getByRole("button", { name: "关闭页签" }).count(), 0);
    assert.equal(await query.getByRole("button", { name: "关闭页签" }).count(), 1);
    const inactiveSession = await appearance(postgresTab);
    const activeQuery = await appearance(query);
    assert.equal(inactiveSession.top, activeQuery.top);
    assert.equal(inactiveSession.height, activeQuery.height);

    await postgresTab.press("Enter");
    await overview.getByText("当前连接数", { exact: true }).waitFor();
    assert.equal(await postgresTab.getAttribute("aria-selected"), "true");
    assert.equal(await query.getAttribute("aria-selected"), "false");
    const activeSession = await appearance(postgresTab);
    const inactiveQuery = await appearance(query);
    assert.deepEqual(activeSession.style, activeQuery.style, "选中会话页签与查询页签的样式一致");
    assert.deepEqual(inactiveSession.style, inactiveQuery.style, "未选中会话页签与查询页签的样式一致");
    assert.equal(activeSession.top, inactiveQuery.top);
    assert.equal(activeSession.height, inactiveQuery.height);
    assert(Math.abs(activeSession.width - inactiveSession.width) < 1, "切换选中状态不应改变会话页签宽度");
    await page.waitForFunction(() => {
      const session = document.getElementById("dw-session-overview-tab");
      const indicator = session?.parentElement.querySelector(".dw-tab-indicator");
      return indicator && indicator.style.visibility === "visible" &&
        Number.parseFloat(indicator.style.left) === session.offsetLeft &&
        Number.parseFloat(indicator.style.top) === session.offsetTop + session.offsetHeight - 2 &&
        Number.parseFloat(indicator.style.width) === session.offsetWidth;
    });
    await overview.getByText("PostgreSQL 16", { exact: true }).waitFor();
    await overview.getByText("reporting.example.test:5432", { exact: true }).waitFor();
    const timestamp = await overview.locator("time").getAttribute("datetime");
    assert(timestamp && Number.isFinite(Date.parse(timestamp)));
    assert(await overview.evaluate(element => element.scrollWidth <= element.clientWidth + 1));

    await infoMode("fail");
    await overview.getByRole("button", { name: "刷新服务器信息" }).click();
    await overview.getByText(/请检查当前账号权限和连接状态/).waitFor();
    await overview.getByText("事务提交数", { exact: true }).waitFor();
    assert.equal(await overview.locator("time").getAttribute("datetime"), timestamp);
    assert.deepEqual(await statusCalls(), ["online", "online"]);

    await query.click();
    await overview.waitFor({ state: "hidden" });
    assert.equal(await query.getAttribute("aria-selected"), "true");

    await infoMode("delay");
    await postgresTab.click();
    await overview.getByText("读取服务器信息…", { exact: true }).waitFor();
    await selectSession("overview-queue");
    await tab("测试队列").click();
    await overview.getByRole("region", { name: "消息系统", exact: true }).getByText("testing").waitFor();
    await overview.getByText("RabbitMQ 4", { exact: true }).waitFor();
    await page.evaluate(() => window.homeFixture.completeDelayedInfo());
    assert.equal(await overview.getByText("旧会话内容", { exact: true }).count(), 0);

    await selectSession("overview-mongo");
    await tab("离线 Mongo 测试").click();
    await overview.getByText("该会话尚未连接", { exact: true }).waitFor();
    await overview.getByText("mongodb://mongo.example.test", { exact: true }).waitFor();
    assert.doesNotMatch(await overview.textContent(), /fixture_(?:user|password|token)/);
    assert(await overview.getByRole("button", { name: "刷新服务器信息" }).isDisabled());
    assert.deepEqual(await statusCalls(), ["online", "online", "online", "overview-queue"]);

    await selectSession("online");
    await query.waitFor();
    assert.equal(await query.getAttribute("aria-selected"), "true");
    assert.deepEqual(errors, []);
    console.log("PASS 工作区首个页签统一样式、位置和宽度、查询保留、200% 缩放、服务器指标刷新、失败回退、跨会话竞态和离线 URI 脱敏");
  } finally {
    await browser.close();
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
