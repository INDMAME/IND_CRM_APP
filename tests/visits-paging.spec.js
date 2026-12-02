const { test, expect, chromium } = require("@playwright/test");
const { build } = require("esbuild");
const { readFile } = require("node:fs/promises");
const path = require("node:path");

const origin = "http://visits-paging.test";
const bsh = "BSH ELECTRODOMESTICOS ESPAÑA, S.A.";
let bundle;
let css;

test.use({ headless: true, isMobile: false, hasTouch: false, deviceScaleFactor: 1, storageState: { cookies: [], origins: [] }, launchOptions: { executablePath: chromium.executablePath() } });

test.beforeAll(async () => {
  const root = path.resolve(__dirname, "..");
  const result = await build({
    stdin: {
      contents: `
        import React, { useState } from "react";
        import { createRoot } from "react-dom/client";
        import ClientSearch from "./Web/wwwroot/react/src/components/visitas/ClientSearchCombobox.tsx";
        import Contacts from "./Web/wwwroot/react/src/components/visitas/ContactsCombobox.tsx";
        function Fixture() {
          const [client, setClient] = useState(null);
          const [contacts, setContacts] = useState([]);
          const mode = location.pathname.slice(1);
          return mode === "contacts"
            ? <><button onClick={() => setClient({ value: "703" })}>Change account</button>
                <Contacts accountNum={client?.value || "702"} value={contacts} onChange={setContacts} portalClassName="visitas-typography" />
                <output>{contacts.map((contact) => contact.value).join(",")}</output></>
            : <><ClientSearch value={client} onSelected={setClient}
                variant={mode === "history" ? "compact" : "default"} showLabel={mode !== "history"}
                label="Account" portalClassName="visitas-typography" />
                <output>{client?.value || ""}</output></>;
        }
        createRoot(document.querySelector("main")).render(<Fixture />);
      `,
      resolveDir: root,
      loader: "tsx",
    },
    bundle: true,
    write: false,
  });
  bundle = result.outputFiles[0].text;
  const [tailwind, layout, visits, history] = await Promise.all(
    ["tailwind.css", "layout.css", "visitas.css", "Historial.css"].map((file) =>
      readFile(path.join(root, "Web/wwwroot/css", file), "utf8")),
  );
  css = { visits: [tailwind, layout, visits].join("\n"), history: [tailwind, layout, history].join("\n") };
});

// Mounts the real selectors and isolates their API calls from the CRM.
async function mount(page, mode, viewport, respond) {
  const calls = [];
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize(viewport);
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/" + mode) return route.fulfill({ contentType: "text/html", body:
      '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
      '<link rel="stylesheet" href="/fixture.css"><script defer src="/fixture.js"></script>' +
      '<body class="visitas-typography"><main class="mx-auto max-w-lg p-6"></main>',
    });
    if (url.pathname === "/fixture.css") return route.fulfill({ contentType: "text/css", body: mode === "history" ? css.history : css.visits });
    if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: bundle });
    if (!url.pathname.endsWith("ForDropdown")) return route.abort();
    const request = {
      key: url.searchParams.get("term") ?? url.searchParams.get("accountNum"),
      page: Number(url.searchParams.get("page")),
      size: Number(url.searchParams.get("pageSize")),
    };
    calls.push(request);
    if (respond && await respond(route, request, calls)) return;
    const contacts = mode === "contacts";
    const total = contacts ? 24 : request.key === "ELECTRO" ? 45 : 1;
    const items = Array.from({ length: total }, (_, i) => contacts
      ? { recId: String(i + 1), name: request.key + " Contact " + (i + 1), cargo: "Sales" }
      : { accountNum: i === 18 ? "702" : String(800 + i), nombreComercial: i === 18 ? bsh : request.key + " " + (i + 1) });
    return route.fulfill({ json: { total, items: items.slice((request.page - 1) * request.size, request.page * request.size) } });
  });
  await page.goto(origin + "/" + mode);
  const input = page.getByRole("combobox");
  if (mode === "contacts") await input.focus();
  else {
    await input.fill("ELECTRO");
    await input.press("Enter");
  }
  return { calls, errors, input, panel: page.getByRole("listbox") };
}

async function geometry(panel) {
  return panel.evaluate((element) => ({
    panel: [element.clientHeight, element.scrollHeight],
    content: [element.firstElementChild.clientHeight, element.firstElementChild.scrollHeight],
    overflow: getComputedStyle(element).overflowY,
    maxHeight: getComputedStyle(element).maxHeight,
  }));
}

async function scroll(panel) {
  await panel.evaluate((element) => {
    element.scrollTop = 0;
    element.scrollTop = element.scrollHeight;
  });
}

async function settle(page) {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

for (const mode of ["create", "history", "contacts"]) {
  for (const large of [false, true]) {
    const viewport = large ? { width: 1440, height: 760 } : { width: 390, height: 360 };
    test(`${mode} pages at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      let releasePage2;
      const gate = new Promise((resolve) => { releasePage2 = resolve; });
      const { calls, errors, panel } = await mount(page, mode, viewport, async (_route, request) => {
        if (request.page === 2) await gate;
        return false;
      });
      const options = panel.getByRole("option");
      try {
        await expect(options).toHaveCount(10);
        if (!large) await expect.poll(async () => (await geometry(panel)).panel[0]).toBeLessThan(400);
        const sizes = await geometry(panel);
        console.log(mode, viewport, sizes);
        expect(sizes.overflow).toBe("auto");
        expect(sizes.content[0]).toBe(sizes.content[1]);
        expect(sizes.panel[1] > sizes.panel[0] + 1).toBe(!large);
        if (!large) await scroll(panel);
        await expect.poll(() => calls.map((call) => call.page), { timeout: 1800 }).toEqual([1, 2]);
        await scroll(panel);
        await settle(page);
        expect(calls).toHaveLength(2);
      } finally {
        releasePage2();
      }
      await expect(options).toHaveCount(20);
      if (mode !== "contacts") {
        await options.getByText(bsh + " (702)", { exact: true }).click();
        await expect(page.locator("output")).toHaveText("702");
        await expect(panel).toBeHidden();
        await page.getByRole("button", { name: "Show client options" }).click();
        // Bringing BSH into view may already reach the end of page two.
        await expect.poll(() => options.count()).toBeGreaterThanOrEqual(20);
      }
      const total = mode === "contacts" ? 24 : 45;
      const lastPage = Math.ceil(total / 10);
      for (let next = 3; next <= lastPage; next++) {
        const expectedCount = Math.min(next * 10, total);
        if (await options.count() < expectedCount) await scroll(panel);
        await expect.poll(() => options.count()).toBeGreaterThanOrEqual(expectedCount);
      }
      if (mode === "contacts") {
        await options.getByText("702 CONTACT 19", { exact: true }).click();
        await expect(page.locator("output")).toHaveText("19");
        await expect(options).toHaveCount(23);
        await page.getByRole("button", { name: "Hide options" }).click();
        await page.getByRole("button", { name: "Show options" }).click();
        await expect(options).toHaveCount(23);
      }
      await scroll(panel);
      await settle(page);
      expect(calls).toEqual(Array.from({ length: lastPage }, (_, i) => ({
        key: mode === "contacts" ? "702" : "ELECTRO", page: i + 1, size: 10,
      })));
      expect(errors).toEqual([]);
    });
  }
}

for (const mode of ["create", "contacts"]) {
  test(`${mode} stops after a failed page and retries only on request`, async ({ page }) => {
    const { calls, errors, panel } = await mount(page, mode, { width: 1440, height: 760 }, async (route, request, previous) => {
      if (request.page !== 2 || previous.length !== 2) return false;
      await route.fulfill({ status: 500, json: { message: "Page unavailable" } });
      return true;
    });
    const retry = panel.getByRole("button", { name: "Load more" });
    await expect(retry).toBeVisible({ timeout: 1800 });
    for (const height of [360, 760, 740]) {
      await page.setViewportSize({ width: 1440, height });
      await scroll(panel);
      await settle(page);
    }
    expect(calls.map((call) => call.page)).toEqual([1, 2]);
    await retry.click();
    await expect(panel.getByRole("option")).toHaveCount(20);
    expect(calls.map((call) => call.page)).toEqual([1, 2, 2]);
    expect(errors).toEqual([]);
  });

  test(`${mode} discards a pending page when the request key changes`, async ({ page }) => {
    let finish;
    const gate = new Promise((resolve) => { finish = resolve; });
    const { calls, input, panel } = await mount(page, mode, { width: 1440, height: 760 }, async (route, request) => {
      if (request.page !== 2 || request.key !== (mode === "contacts" ? "702" : "ELECTRO")) return false;
      await gate;
      await route.fulfill({ json: { total: 45, items: [{ accountNum: "702", nombreComercial: bsh, recId: "999", name: "Stale contact" }] } });
      return true;
    });
    try {
      await expect.poll(() => calls.length, { timeout: 1800 }).toBe(2);
      if (mode === "contacts") {
        await page.getByRole("button", { name: "Change account" }).click();
        await input.focus();
      } else {
        await input.fill("OTHER");
        await input.press("Enter");
      }
      await expect(panel.getByRole("option", { name: mode === "contacts" ? /703 CONTACT 1 SALES/ : /OTHER 1/ })).toHaveCount(1);
    } finally {
      finish();
    }
    await settle(page);
    await expect(panel.getByRole("option", { name: /Stale contact|BSH/i })).toHaveCount(0);
    expect(calls[2]).toMatchObject({ page: 1, key: mode === "contacts" ? "703" : "OTHER" });
  });
}

// Only an open panel can request more rows on resize.
test("accounts remeasure on resize and stop at an empty page", async ({ page }) => {
  const { calls, panel, input } = await mount(page, "create", { width: 390, height: 360 }, async (route, request) => {
    if (request.page !== 2) return false;
    await route.fulfill({ json: { total: 45, items: [] } });
    return true;
  });
  const options = panel.getByRole("option");
  await expect(options).toHaveCount(10);
  await input.press("Escape");
  await expect(panel).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 760 });
  await settle(page);
  expect(calls.map((call) => call.page)).toEqual([1]);
  await page.setViewportSize({ width: 390, height: 360 });
  await page.getByRole("button", { name: "Show client options" }).click();
  await expect(options).toHaveCount(10);
  expect(calls.map((call) => call.page)).toEqual([1]);
  await page.setViewportSize({ width: 1440, height: 760 });
  await expect.poll(() => calls.map((call) => call.page)).toEqual([1, 2]);
  await expect(input).toHaveAttribute("aria-busy", "false");
  await expect(options).toHaveCount(10);
  await page.setViewportSize({ width: 1440, height: 900 });
  await settle(page);
  expect(calls.map((call) => call.page)).toEqual([1, 2]);
});

test("contacts fetch later matches when the local filter shrinks the list", async ({ page }) => {
  const { calls, input, panel } = await mount(page, "contacts", { width: 390, height: 360 });
  await expect(panel.getByRole("option")).toHaveCount(10);
  expect((await geometry(panel)).panel[0]).toBeLessThan((await geometry(panel)).panel[1]);
  await input.fill("Contact 19");
  await expect(panel.getByRole("option")).toHaveCount(1);
  await expect(panel.getByText("702 CONTACT 19", { exact: true })).toBeVisible();
  await expect.poll(() => calls.map((call) => call.page)).toEqual([1, 2, 3]);
});
