from playwright.sync_api import sync_playwright, expect
from helpers import login, open_graph, graph, root, origin, node_id
import uuid
import json

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/chromium")
    owner = login(browser, "owner")
    editor = login(browser, "editor")
    open_graph(owner, "Граф для проверки")
    open_graph(editor, "Граф для проверки", False)
    expect(owner.get_by_label("Участники графа (2)")).to_be_visible()
    a = owner.get_by_test_id("rf__node-test-product")
    b = owner.get_by_test_id("rf__node-test-transformation")
    history = "История посещений и закладки"
    current = owner.get_by_label(history).locator("option").first
    requests = []
    owner.on(
        "request", lambda r: requests.append(r.url) if r.method == "POST" else None
    )
    a.hover()
    owner.keyboard.down("Control")
    expect(owner.get_by_role("tooltip")).to_contain_text("Исходное описание")
    owner.keyboard.up("Control")
    expect(owner.get_by_role("tooltip")).to_have_count(0)
    assert not requests, requests
    a.click()
    expect(current).to_have_text("Продукт А")
    b.click(timeout=4000)
    expect(current).to_have_text("Продукт Б")
    owner.get_by_label("Назад по продуктам").click()
    expect(current).to_have_text("Продукт А")
    owner.keyboard.press("Alt+ArrowRight")
    expect(current).to_have_text("Продукт Б")
    expect(editor.get_by_label(history)).to_have_count(0)
    owner.get_by_role("button", name="Фокус", exact=True).click(timeout=4000)
    a.click(timeout=4000)
    expect(current).to_have_text("Продукт А")
    browser.close()
    print("Navigation passed")
